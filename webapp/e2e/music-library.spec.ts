import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { POST as command } from "../src/app/api/media-players/[id]/command/route";
import { GET as artwork } from "../src/app/api/media-players/[id]/artwork/route";
import { GET as assistantReads, POST as assistantWrites } from "../src/app/api/integration/v1/media/route";
import { hashIntegrationToken } from "../src/lib/integration-auth";
import { disconnect } from "../src/plugins/media/server/socket";
import { Denied } from "../src/plugins/media/server/errors";
import { listPlayers, operate } from "../src/plugins/media/server/service";
import type { ScreenOperation } from "../src/plugins/media/server/protocol";
import type { MediaPlayerReading, MusicNode } from "../src/plugins/media/types";
import { MusicStandIn } from "./helpers/music-stand-in";
import { SESSION_ROW, STUB_FAMILY, installRouteDbStub, routeDbAnswer, rows, stubCookie } from "./helpers/route-db-stub";

/**
 * The library, search, queue and favourites of Music Assistant as the family's
 * screens ask for them over the command route: what is sent, what may be sent
 * back, and who may not ask at all.
 */

installRouteDbStub();
const OTHER = "c1a0de00-5e55-4000-8000-0000000fa002";
const KITCHEN = "c1a0de00-5e55-4000-8000-0000000fb001";
const THEIRS = "c1a0de00-5e55-4000-8000-0000000fb002";
const fetchBefore = globalThis.fetch;
const bearer = "kbi_music_library_test";
let music: MusicStandIn;

test.beforeEach(async () => {
  music = await new MusicStandIn().start();
  music.add("kitchen");
  const device = (id: string, family_id: string) => ({
    id, family_id, driver: "music_assistant", nickname: "kitchen",
    config: { player_id: "kitchen", server_id: "stand-in", mcp: true },
  });
  const players = [device(KITCHEN, STUB_FAMILY), device(THEIRS, OTHER)];
  rows.integration_secrets = [STUB_FAMILY, OTHER].map((family_id) => ({
    family_id, key: "music_assistant", value: { url: music.url, token: "good" },
  }));
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin === music.url) return new Response("picture", { headers: { "content-type": "image/jpeg" } });
    if (url.pathname.endsWith("/media_players"))
      return Response.json(players.filter((p) => "eq." + p.family_id === url.searchParams.get("family_id")));
    if (url.pathname.endsWith("/integration_tokens"))
      return Response.json([
        {
          id: "tok", family_id: STUB_FAMILY, name: "Assistant", scopes: ["home:read", "home:control"],
          token_hash: hashIntegrationToken(bearer), expires_at: null, revoked_at: null,
          last_used_at: new Date().toISOString(), oauth_client_id: null, resource: null,
        },
      ]);
    const answer = routeDbAnswer(input, init);
    if (!answer) throw new Error("unexpected request");
    return answer;
  }) as typeof fetch;
});
test.afterEach(async () => {
  for (const family of [STUB_FAMILY, OTHER]) disconnect(family);
  await music.stop();
  SESSION_ROW.family_id = STUB_FAMILY;
  globalThis.fetch = fetchBefore;
});

async function send(operation: object, id = KITCHEN) {
  const response = await command(
    new NextRequest("http://localhost/api", { method: "POST", headers: { cookie: stubCookie }, body: JSON.stringify(operation) }),
    { params: Promise.resolve({ id }) },
  );
  return { status: response.status, body: await response.json() };
}
/** Asks and expects an answer. */
async function ask(operation: ScreenOperation) {
  const { status, body } = await send(operation);
  expect(status, JSON.stringify(body)).toBe(200);
  return body;
}
const titles = (page: { nodes: MusicNode[] }) => page.nodes.map((n) => n.title);
/** An album of three songs and a playlist, the way Music Assistant links them. */
function shelf() {
  const artist = music.put("artist", "Klavierduo Nord");
  const by = [{ name: artist.name, uri: artist.uri }];
  const album = music.put("album", "Am Hafen", {
    artists: by, year: 2024, metadata: { images: [{ type: "fanart", proxy_id: "wide" }, { type: "thumb", proxy_id: "cover1" }] },
  });
  const songs = ["Leinen los", "Ebbe", "Flut"].map((name, i) =>
    music.put("track", name, { artists: by, album: { name: album.name, uri: album.uri, image: { type: "thumb", proxy_id: "cover1" } }, duration: 100 + i, track_number: i + 1 }),
  );
  const file = music.put("track", "Heimweg", {
    provider: "filesystem_local--x1", uri: "filesystem_local--x1://track/Klavierduo Nord/Am Hafen/08 - Heimweg.mp3",
    item_id: "Klavierduo Nord/Am Hafen/08 - Heimweg.mp3",
  });
  const playlist = music.put("playlist", "Sonntagmorgen", { owner: "Familie" });
  music.holds.set(album.uri, songs.map((s) => s.uri));
  music.holds.set(playlist.uri, [file.uri, songs[0].uri]);
  music.holds.set(artist.uri, [album.uri, ...songs.map((s) => s.uri)]);
  return { artist, album, songs, file, playlist };
}
const writes = () => music.calls.filter((c) => /play_media|favorites/.test(c));

test("the library comes page by page, and as favourites only", async () => {
  for (let i = 1; i <= 52; i++) music.put("album", "Album " + i, { favorite: i === 51 });
  const first = await ask({ kind: "library", category: "albums" });
  expect([first.nodes.length, first.more]).toEqual([50, true]);
  const second = await ask({ kind: "library", category: "albums", offset: 50 });
  expect(second).toMatchObject({ more: false });
  expect(titles(second)).toEqual(["Album 51", "Album 52"]);
  expect(second.nodes.map((n: MusicNode) => n.favorite)).toEqual([true, false]);
  expect(titles(await ask({ kind: "library", category: "albums", favorite: true }))).toEqual(["Album 51"]);
});

test("a search is grouped by kind and names the services it reached", async () => {
  for (let i = 1; i <= 6; i++) music.put("track", "Hafen " + i);
  music.put("radio", "Hafenradio");
  const provider = { available: true, is_streaming_provider: true, supported_features: ["search"] };
  music.services = [
    { ...provider, name: "Streamy" },
    { ...provider, name: "Files", is_streaming_provider: false },
    { ...provider, name: "Gone", available: false },
  ];
  const all = await ask({ kind: "search", query: "hafen" });
  expect(all.groups.map((g: { category: string; nodes: MusicNode[]; more: boolean }) => [g.category, g.nodes.length, g.more])).toEqual([
    ["tracks", 5, true],
    ["radios", 1, false],
  ]);
  expect(all.services).toEqual(["Streamy"]);
  const songs = await ask({ kind: "search", query: "hafen", category: "tracks" });
  expect(songs.groups).toHaveLength(1);
  expect(songs.groups[0].nodes).toHaveLength(6);
  expect(music.sent("music/search").at(-1)).toMatchObject({ media_types: ["track"] });
});

const shown = (answer: { groups: { category: string; nodes: MusicNode[] }[] }) => answer.groups.map((g) => [g.category, titles(g)]);
const stationSearches = () => music.sent("music/search").filter((a) => String(a.media_types) === "radio").map((a) => a.search_query);

test("without a source that has stations, a search that found none says so", async () => {
  music.put("track", "1 Live Your Life");
  const source = (domain?: string, available = true) => ({ name: "Source", domain, available, supported_features: ["search"] });
  const none = async (...services: object[]) => {
    // Its sources are read again only on a new connection.
    disconnect(STUB_FAMILY);
    music.services = services;
    return (await ask({ kind: "search", query: "1 live" })).noStations;
  };
  // Apple Music can be searched as well, but knows no broadcasters.
  expect(await none(source("apple_music"), source("builtin"), source("ambient_sounds"))).toBe(true);
  // Never a claim when it cannot be told, or when the source is there and only away.
  expect(await none(source("apple_music"), source("radiobrowser"))).toBe(false);
  expect(await none(source("apple_music"), source("radiobrowser", false))).toBe(false);
  expect(await none(source("apple_music"), source("something_new"))).toBe(false);
  expect(await none(source("apple_music"), source())).toBe(false);
  expect(await none()).toBe(false);
  // Not beside a station that was found, nor when only songs were asked for.
  disconnect(STUB_FAMILY);
  music.services = [source("apple_music")];
  expect(await ask({ kind: "search", query: "1 live", category: "tracks" })).toMatchObject({ noStations: false });
  music.put("radio", "1 Live");
  expect(await ask({ kind: "search", query: "1 live" })).toMatchObject({ noStations: false });
});

test("a station is searched once more without the spaces, and only then", async () => {
  music.put("radio", "1LIVE");
  music.put("track", "1 Live Your Life");
  expect(shown(await ask({ kind: "search", query: "1 live" }))).toEqual([["radios", ["1LIVE"]], ["tracks", ["1 Live Your Life"]]]);
  expect(stationSearches()).toEqual(["1live"]);
  expect(shown(await ask({ kind: "search", query: "1 live", category: "radios" }))).toEqual([["radios", ["1LIVE"]]]);
  expect(stationSearches()).toEqual(["1live", "1 live", "1live"]);
  // Others with these words do not keep it away, and one that both searches find is there once.
  music.put("radio", "WDR 1 LIVE, 1LIVE");
  expect(shown(await ask({ kind: "search", query: "1 live", category: "radios" }))).toEqual([["radios", ["1LIVE", "WDR 1 LIVE, 1LIVE"]]]);
  music.asked.length = 0;
  // No spaces, the station itself found already, or no station asked for: once is enough.
  await ask({ kind: "search", query: "nirgendwo" });
  music.put("radio", "1 Live");
  await ask({ kind: "search", query: "1 live" });
  await ask({ kind: "search", query: "1 live", category: "tracks" });
  expect(stationSearches()).toEqual([]);
});

test("the best hit comes first, and a station that is listed several times once", async () => {
  music.put("track", "Not 1LIVE at all");
  const picture = { image: { type: "thumb", proxy_id: "one" } };
  music.put("radio", "Best of 1LIVE", picture);
  music.put("radio", "1LIVE diGGi", picture);
  for (let i = 0; i < 6; i++) music.put("radio", "Hits, 1LIVE " + i);
  // Behind more than are shown.
  music.put("radio", "1LIVE", picture);
  music.put("radio", "1Live", picture);
  music.put("radio", "1LIVE", { image: { type: "thumb", proxy_id: "another" } });
  const answer = await ask({ kind: "search", query: "1live" });
  expect(shown(answer)).toEqual([
    ["radios", ["1LIVE", "1LIVE", "1LIVE diGGi", "Best of 1LIVE", "Hits, 1LIVE 0"]],
    ["tracks", ["Not 1LIVE at all"]],
  ]);
  expect(answer.groups[0].more).toBe(true);
  // Nothing is called that: the kinds keep their order.
  expect(shown(await ask({ kind: "search", query: "live a" })).map(([category]) => category)).toEqual(["tracks"]);
  expect(shown(await ask({ kind: "search", query: "1l" })).map(([category]) => category)).toEqual(["tracks", "radios"]);
});

test("an album, a playlist and an artist open with what they hold", async () => {
  shelf();
  const [album] = (await ask({ kind: "library", category: "albums" })).nodes as MusicNode[];
  const open = await ask({ kind: "open", item: album.id });
  expect(open.item).toMatchObject({ title: "Am Hafen", artist: "Klavierduo Nord", year: 2024, openable: true });
  expect(titles(open.tracks)).toEqual(["Leinen los", "Ebbe", "Flut"]);
  expect(open.tracks.nodes[1]).toMatchObject({ track: 2, duration: 101, albumId: album.id });

  const [playlist] = (await ask({ kind: "library", category: "playlists" })).nodes as MusicNode[];
  expect(playlist.owner).toBe("Familie");
  // A song of a music folder has its path for an address, spaces and all.
  expect(titles((await ask({ kind: "open", item: playlist.id })).tracks)).toEqual(["Heimweg", "Leinen los"]);

  const artist = await ask({ kind: "open", item: album.artistId! });
  expect(titles(artist.albums)).toEqual(["Am Hafen"]);
  // No service knows its best songs, so these are simply its songs.
  expect(titles(artist.tracks)).toEqual(["Leinen los", "Ebbe", "Flut"]);
  expect(artist.tracks.popular).toBeUndefined();
  expect(await ask({ kind: "open", item: album.artistId!, part: "tracks" })).toMatchObject({ tracks: { more: false } });
  expect((await send({ kind: "open", item: open.tracks.nodes[0].id })).status).toBe(404);
});

test("covers go through the proxy in two sizes, and only as they were signed", async () => {
  shelf();
  const [album] = (await ask({ kind: "library", category: "albums" })).nodes as MusicNode[];
  const asked: string[] = [];
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith(music.url)) asked.push(url.slice(music.url.length));
    return inner(input, init);
  }) as typeof fetch;
  const get = (src: string) =>
    artwork(
      new NextRequest(`http://localhost/api?family_id=${STUB_FAMILY}&src=${encodeURIComponent(src)}`, { headers: { cookie: stubCookie } }),
      { params: Promise.resolve({ id: KITCHEN }) },
    );
  const large = album.artworkUrl!.replace("/ma/thumb/", "/ma/cover/");
  expect((await get(album.artworkUrl!)).status).toBe(200);
  expect((await get(large)).status).toBe(200);
  expect(asked).toEqual(["/imageproxy/cover1?size=160", "/imageproxy/cover1?size=512"]);
  expect((await get(large.slice(0, -2) + "AA")).status).not.toBe(200);
  expect(asked).toHaveLength(2);
});

test("an album starts at one song, and items are lined up next or at the end", async () => {
  const { album, songs, playlist } = shelf();
  const [node] = (await ask({ kind: "library", category: "albums" })).nodes as MusicNode[];
  const { tracks } = await ask({ kind: "open", item: node.id });
  await ask({ kind: "start", item: node.id, mode: "now", from: tracks.nodes[1].id, shuffle: false });
  await ask({ kind: "start", item: tracks.nodes[2].id, mode: "next" });
  const [list] = (await ask({ kind: "library", category: "playlists" })).nodes as MusicNode[];
  await ask({ kind: "start", item: list.id, mode: "end" });
  expect(music.sent("player_queues/play_media")).toEqual([
    { queue_id: "kitchen", media: album.uri, option: "replace", start_item: songs[1].uri, shuffle: false },
    { queue_id: "kitchen", media: songs[2].uri, option: "next" },
    { queue_id: "kitchen", media: playlist.uri, option: "add" },
  ]);
  // To begin with a song makes sense in a list, when it plays now.
  for (const wrong of [
    { item: tracks.nodes[0].id, mode: "now", from: tracks.nodes[1].id },
    { item: node.id, mode: "next", from: tracks.nodes[1].id },
    { item: node.id, mode: "now", from: list.id },
  ])
    expect((await send({ kind: "start", ...wrong })).status).toBe(404);
  expect(music.sent("player_queues/play_media")).toHaveLength(3);
});

test("something gone from the library is said to be gone", async () => {
  shelf();
  const [album] = (await ask({ kind: "library", category: "albums" })).nodes as MusicNode[];
  music.library = [];
  expect(await send({ kind: "start", item: album.id, mode: "now" })).toEqual({ status: 409, body: { error: "not_found" } });
});

test("nothing but a handle of this family is opened, played or liked", async () => {
  const { album } = shelf();
  const [mine] = (await ask({ kind: "library", category: "albums" })).nodes as MusicNode[];
  const { tracks } = await ask({ kind: "open", item: mine.id });
  SESSION_ROW.family_id = OTHER;
  const theirs = (await send({ kind: "library", category: "albums" }, THEIRS)).body.nodes[0] as MusicNode;
  SESSION_ROW.family_id = STUB_FAMILY;
  expect(theirs.title).toBe(mine.title);
  expect(theirs.id).not.toBe(mine.id);

  const signature = mine.id.slice(0, 44);
  const handles = [
    album.uri,
    "http://example.invalid/song.mp3",
    "file:///etc/passwd",
    signature + Buffer.from("library://album/999").toString("base64url"),
    theirs.id,
    // A cover's address is signed for something else.
    mine.artworkUrl!.slice("/ma/thumb/".length),
  ];
  const before = music.calls.filter((c) => c.startsWith("music/")).length;
  for (const item of handles) {
    for (const operation of [
      { kind: "open", item },
      { kind: "open", item, part: "tracks" },
      { kind: "start", item, mode: "now" },
      { kind: "start", item, mode: "next" },
      { kind: "start", item, mode: "end" },
      { kind: "start", item: mine.id, mode: "now", from: item },
      { kind: "favorite", item, on: true },
      { kind: "favorite", item, on: false },
    ])
      expect((await send(operation)).status, JSON.stringify(operation)).toBe(404);
  }
  expect(writes()).toEqual([]);
  expect(music.calls.filter((c) => c.startsWith("music/"))).toHaveLength(before);
  // The same calls do work with the family's own.
  await ask({ kind: "start", item: mine.id, mode: "now", from: tracks.nodes[0].id });
});

test("hearts are set by address and taken away by the library's number", async () => {
  const { file } = shelf();
  const own = music.put("track", "Heimweg", { same: file.item_id });
  const [playlist] = (await ask({ kind: "library", category: "playlists" })).nodes as MusicNode[];
  const [song] = (await ask({ kind: "open", item: playlist.id })).tracks.nodes as MusicNode[];
  await ask({ kind: "favorite", item: song.id, on: true });
  expect(music.sent("music/favorites/add_item")).toEqual([{ item: file.uri }]);
  own.favorite = true;
  await ask({ kind: "favorite", item: song.id, on: false });
  expect(music.sent("music/favorites/remove_item")).toEqual([{ media_type: "track", library_item_id: own.item_id }]);
  expect(own.favorite).toBe(false);
});

test("without the right to change the library, the answer says so", async () => {
  const { album, songs } = shelf();
  music.mayWrite = false;
  music.current.set("kitchen", songs[0].uri);
  const [node] = (await ask({ kind: "library", category: "albums" })).nodes as MusicNode[];
  const refused = { status: 403, body: { error: "not_allowed" } };
  expect(await send({ kind: "favorite", item: node.id, on: true })).toEqual(refused);
  expect(await send({ kind: "favorite", item: node.id, on: false })).toEqual(refused);
  expect(await send({ kind: "favoritePlaying", on: true })).toEqual(refused);
  expect(album.favorite).toBe(false);
});

test("liking what a station plays says which song was saved, or that none was found", async () => {
  const { songs } = shelf();
  music.set("kitchen", { current_media: { title: "Flut (Live)", artist: "Klavierduo Nord", media_type: "radio", album: "Hafenradio" } });
  expect(await send({ kind: "favoritePlaying", on: true })).toEqual({ status: 409, body: { error: "song_unknown" } });
  music.current.set("kitchen", songs[2].uri);
  const saved = await ask({ kind: "favoritePlaying", on: true });
  expect(saved).toEqual({ ok: true, favorite: true, song: { title: "Flut", artist: "Klavierduo Nord" } });
  expect(songs[2].favorite).toBe(true);
  expect(await ask({ kind: "favoritePlaying", on: false })).toMatchObject({ favorite: false });
  expect(songs[2].favorite).toBe(false);
});

test("the queue shows covers, and shuffle and repeat are set on it", async () => {
  const { songs, artist, album } = shelf();
  music.items = [
    { queue_item_id: "q1", name: "Klavierduo Nord - Leinen los", duration: 100, image: { type: "thumb", proxy_id: "cover1" }, media_item: songs[0] },
    { queue_item_id: "q2", name: "Something else" },
  ];
  const { items, remaining } = await ask({ kind: "upNext" });
  expect(remaining).toBe(1);
  expect(items[0]).toMatchObject({ name: "Leinen los", duration: 100, current: true, locked: true, node: { type: "track", title: "Leinen los" } });
  expect(items[0].artworkUrl).toMatch(/^\/ma\/thumb\//);
  expect(items[1]).toEqual({ queue_item_id: "q2", name: "Something else", current: false, locked: false });
  // Its menu leads to the album and the artist.
  expect((await ask({ kind: "open", item: items[0].node.albumId })).item.title).toBe(album.name);
  expect((await ask({ kind: "open", item: items[0].node.artistId })).item.title).toBe(artist.name);

  await ask({ kind: "shuffle", on: true });
  await ask({ kind: "repeat", mode: "one" });
  expect((await listPlayers(STUB_FAMILY, false)).players[0]).toMatchObject({ shuffle: true, repeat: "one" });
  // A station alone has no order, and nothing to skip to.
  music.set("kitchen", { current_media: { title: "Hafenradio", media_type: "radio" } });
  music.queues[0] = { ...music.queues[0], items: 1 };
  music.emit("queue_updated", "kitchen");
  await expect.poll(async () => (await listPlayers(STUB_FAMILY, false)).players[0].capabilities).not.toContain("shuffle");
  const state = (await listPlayers(STUB_FAMILY, false)).players[0] as MediaPlayerReading;
  for (const none of ["repeat", "next", "previous"]) expect(state.capabilities).not.toContain(none);
  expect(state.shuffle).toBeUndefined();
  expect((await send({ kind: "shuffle", on: false })).status).toBe(404);
});

test("assistants reach none of it and are told nothing new", async () => {
  const { album, songs } = shelf();
  music.current.set("kitchen", songs[0].uri);
  const [node] = (await ask({ kind: "library", category: "albums" })).nodes as MusicNode[];
  const asked = music.calls.length;
  const operations: ScreenOperation[] = [
    { kind: "recent" },
    { kind: "library", category: "albums" },
    { kind: "search", query: "hafen" },
    { kind: "open", item: node.id },
    { kind: "upNext" },
    { kind: "start", item: node.id, mode: "now" },
    { kind: "favorite", item: node.id, on: true },
    { kind: "favoritePlaying", on: true },
    { kind: "shuffle", on: true },
    { kind: "repeat", mode: "one" },
  ];
  const actor = { id: "tok", type: "integration", name: "Assistant" } as unknown as Parameters<typeof operate>[3];
  for (const operation of operations) {
    const response = await assistantWrites(
      new NextRequest("http://localhost/api", {
        method: "POST",
        headers: { authorization: "Bearer " + bearer, "idempotency-key": "music-" + operation.kind },
        body: JSON.stringify({ player_id: KITCHEN, operation }),
      }),
    );
    expect(response.status, operation.kind).toBe(400);
    // Even if a route let it through.
    await expect(operate(STUB_FAMILY, KITCHEN, operation, actor), operation.kind).rejects.toThrow(Denied);
  }
  expect(music.calls).toHaveLength(asked);
  expect(album.favorite).toBe(false);

  const response = await assistantReads(new NextRequest("http://localhost/api", { headers: { authorization: "Bearer " + bearer } }));
  const [player] = (await response.json()).players;
  expect(player.title).toBe("Morgenlicht");
  for (const field of ["shuffle", "repeat", "favorite", "group", "artworkUrl"]) expect(player).not.toHaveProperty(field);
  for (const capability of ["shuffle", "repeat", "favorite"]) expect(player.capabilities).not.toContain(capability);
  expect(music.calls).not.toContain("players/currently_playing_track");
});
