import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { GET } from "../src/app/api/realtime/route";
import { RealtimeHub } from "../src/lib/realtime/hub";
import { MUSIC_TIMES, MusicLive } from "../src/plugins/media/server/live";
import { disconnect } from "../src/plugins/media/server/socket";
import { listPlayers, operate } from "../src/plugins/media/server/service";
import { MusicStandIn } from "./helpers/music-stand-in";
import { SESSION_ROW, STUB_FAMILY, installRouteDbStub, routeDbAnswer, rows, stubCookie } from "./helpers/route-db-stub";

/**
 * The server's live link to Music Assistant: what a change there puts on the
 * streams of the family's screens, and when the connection is there at all.
 */

installRouteDbStub();

const OTHER = "c1a0de00-5e55-4000-8000-0000000fa002";
const holder = globalThis as unknown as { __tiedenwerkRealtimeHub?: RealtimeHub; __tiedenwerkMusicLive?: MusicLive };
const before = { ...holder };
const { fetch: realFetch, setTimeout: realSetTimeout } = globalThis;
const pause = (ms: number) => new Promise((r) => realSetTimeout(r, ms));

let players: { id: string; family_id: string; driver: string; nickname: string; config: object }[];
let servers: MusicStandIn[];
let hub: RealtimeHub;
let notify: (payload: string) => void;
let abort: AbortController;
let databaseReads = 0;
/** Holds the next answer about the saved login back, as it was when it was asked for. */
let hold: Promise<void> | null;
/** Some of the waits, shorter. */
const shorten = (waits: Record<number, number>) => {
  globalThis.setTimeout = ((callback: () => void, ms?: number, ...args: []) =>
    realSetTimeout(callback, waits[ms ?? 0] ?? ms, ...args)) as typeof setTimeout;
};

test.beforeEach(() => {
  players = [];
  servers = [];
  hold = null;
  abort = new AbortController();
  hub = holder.__tiedenwerkRealtimeHub = new RealtimeHub(async (handlers) => {
    notify = handlers.onNotify;
    return { ping: async () => {}, end: async () => {} };
  });
  holder.__tiedenwerkMusicLive = new MusicLive(() => hub, { ...MUSIC_TIMES, linger: 100, retry: 200 });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    databaseReads++;
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.pathname.endsWith("/media_players")) {
      const family = url.searchParams.get("family_id")?.slice(3);
      return Response.json(players.filter((p) => p.family_id === family));
    }
    const answer = routeDbAnswer(input, init);
    if (hold && url.pathname.endsWith("/integration_secrets")) {
      const held = hold;
      hold = null;
      await held;
    }
    if (!answer) throw new Error("unexpected request");
    return answer;
  }) as typeof fetch;
});
test.afterEach(async () => {
  abort.abort();
  await pause(150);
  for (const family of [STUB_FAMILY, OTHER]) disconnect(family);
  for (const server of servers) await server.stop();
  SESSION_ROW.family_id = STUB_FAMILY;
  globalThis.fetch = realFetch;
  globalThis.setTimeout = realSetTimeout;
  holder.__tiedenwerkRealtimeHub = before.__tiedenwerkRealtimeHub;
  holder.__tiedenwerkMusicLive = before.__tiedenwerkMusicLive;
});

const row = (id: string, family_id = STUB_FAMILY, server_id = "stand-in") => ({
  id: "row-" + id, family_id, driver: "music_assistant", nickname: id, config: { player_id: id, server_id },
});
function connectTo(server: MusicStandIn, family_id = STUB_FAMILY) {
  rows.integration_secrets = rows.integration_secrets.filter((r) => r.family_id !== family_id);
  rows.integration_secrets.push({ family_id, key: "music_assistant", value: { url: server.url, token: "good" } });
}
async function server(id = "stand-in", port = 0) {
  const made = await new MusicStandIn(id).start("127.0.0.1", port);
  servers.push(made);
  return made;
}
/** One family with a speaker that plays. */
async function house() {
  const music = await server();
  music.add("kitchen");
  players.push(row("kitchen"));
  connectTo(music);
  return music;
}
/** A screen's stream: `media()` is what it was told about its players, in order. */
async function screen(family = STUB_FAMILY) {
  SESSION_ROW.family_id = family;
  const leave = new AbortController();
  const response = await GET(
    new NextRequest("http://localhost/api/realtime", {
      headers: { cookie: stubCookie }, signal: AbortSignal.any([abort.signal, leave.signal]),
    }),
  );
  let text = "";
  void (async () => {
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) text += part.value;
  })().catch(() => {});
  const all = () =>
    [...text.matchAll(/event: (\w+)\ndata: (.*)\n\n/g)].map(([, name, data]) => ({ name, data: JSON.parse(data) }));
  const media = () => all().filter((m) => m.name === "media").map((m) => m.data);
  return {
    text: () => text,
    media,
    first: () => media().at(-1)?.players[0],
    live: () => all().filter((m) => m.name === "media_live").map((m) => m.data.up),
    leave: () => leave.abort(),
  };
}
/** The same once the first reading has arrived and nothing more is on its way. */
async function settled(family = STUB_FAMILY) {
  const s = await screen(family);
  await expect.poll(() => s.live()).toEqual([true]);
  await pause(400);
  return s;
}

test("a change at the server is on the stream, as the states route would answer it", async () => {
  const music = await house();
  const s = await settled();
  music.play("kitchen", "Regen", 0);
  const at = Date.now();
  music.emit("player_updated", "kitchen");
  await expect.poll(() => s.first()?.title, { intervals: [10] }).toBe("Regen");
  expect(Date.now() - at).toBeLessThan(600);
  expect(s.media().at(-1).players).toEqual(JSON.parse(JSON.stringify(await listPlayers(STUB_FAMILY, false))).players);
  // A screen that connects later is told at once, and asks the server nothing.
  const { reads } = music;
  const second = await screen();
  await expect.poll(() => second.first()?.title).toBe("Regen");
  expect(second.live()).toEqual([true]);
  expect(music.reads).toBe(reads);
  expect(music.connections).toBe(1);
  expect(s.text() + second.text()).not.toMatch(/good|127\.0\.0\.1/);
});

test("fifty steps of a volume drag are a few readings, and the last one arrives", async () => {
  const music = await house();
  const s = await settled();
  const [reads, told] = [music.reads, s.media().length];
  for (let step = 1; step <= 50; step++) {
    music.set("kitchen", { volume_level: 20 + step });
    music.emit("player_updated", "kitchen");
    await pause(20);
  }
  await expect.poll(() => s.first()?.volume).toBe(0.7);
  await pause(400);
  // One about every 300 ms, for a drag of a good second; more only on a slow machine.
  expect(music.reads - reads).toBeGreaterThan(1);
  expect(music.reads - reads).toBeLessThan(12);
  expect(s.media().length - told).toBeLessThanOrEqual(music.reads - reads);
});

test("time going by is neither read nor told, a jump in the song is", async () => {
  const music = await house();
  const s = await settled();
  const [reads, told] = [music.reads, s.media().length];
  for (let i = 0; i < 10; i++) {
    music.emit("queue_time_updated", "kitchen", 10 + i);
    await pause(60);
  }
  await pause(300);
  expect(music.reads).toBe(reads);
  // An update that only says the time is where every screen counts it to be.
  const media = music.players[0].current_media as { elapsed_time: number; elapsed_time_last_updated: number };
  const now = Date.now() / 1000;
  music.play("kitchen", "Morgenlicht", media.elapsed_time + now - media.elapsed_time_last_updated, now);
  music.emit("player_updated", "kitchen");
  await expect.poll(() => music.reads).toBe(reads + 1);
  await pause(100);
  expect(s.media()).toHaveLength(told);

  music.play("kitchen", "Morgenlicht", 300);
  music.emit("player_updated", "kitchen");
  await expect.poll(() => s.media().length).toBe(told + 1);
  expect(s.first().position).toBe(300);
});

test("a changed queue is named, whether its place or its songs changed", async () => {
  const music = await house();
  const s = await settled();
  const told = s.media().length;
  music.emit("queue_items_updated", "kitchen");
  await expect.poll(() => s.media().length).toBe(told + 1);
  expect(s.media().at(-1).queues).toEqual(["row-kitchen"]);
  music.queues = music.queues.map((q) => ({ ...q, current_index: 1 }));
  music.emit("queue_updated", "kitchen");
  await expect.poll(() => s.media().length).toBe(told + 2);
  expect(s.media().at(-1).queues).toEqual(["row-kitchen"]);
  music.set("kitchen", { volume_level: 50 });
  music.emit("player_updated", "kitchen");
  await expect.poll(() => s.media().length).toBe(told + 3);
  expect(s.media().at(-1).queues).toEqual([]);
});

test("a lost connection is said at once, and the way back is found without a screen asking", async () => {
  const music = await house();
  const s = await settled();
  const { port } = music;
  await music.stop();
  await expect.poll(() => s.live(), { intervals: [10], timeout: 1_000 }).toEqual([true, false]);
  await expect.poll(() => s.first()).toEqual({
    id: "row-kitchen", name: "kitchen", driver: "music_assistant", status: "unavailable", capabilities: [],
  });
  servers = [];
  const back = await server("stand-in", port);
  back.add("kitchen");
  back.play("kitchen", "Heimweg", 5);
  await expect.poll(() => s.live(), { timeout: 10_000 }).toEqual([true, false, true]);
  await expect.poll(() => s.first()?.title).toBe("Heimweg");
});

test("two families hear their own server and nothing of the other's", async () => {
  const mine = await house();
  const theirs = await server("other");
  theirs.add("study");
  players.push(row("study", OTHER, "other"));
  connectTo(theirs, OTHER);
  const a = await settled();
  const b = await settled(OTHER);
  const told = a.media().length;
  theirs.play("study", "Geheim", 0);
  theirs.emit("player_updated", "study");
  await expect.poll(() => b.first()?.title).toBe("Geheim");
  await theirs.stop();
  servers = [mine];
  await expect.poll(() => b.live()).toEqual([true, false]);
  expect(a.media()).toHaveLength(told);
  expect(a.live()).toEqual([true]);
  expect(a.text()).not.toMatch(/Geheim|study/);
  expect(b.text()).not.toContain("kitchen");
});

test("another address is followed at once, and a removed one is let go", async () => {
  const old = await house();
  const s = await settled();
  const next = await server();
  next.add("kitchen");
  next.play("kitchen", "Umzug", 0);
  connectTo(next);
  // What the settings route calls after it has stored the new address.
  disconnect(STUB_FAMILY);
  await expect.poll(() => s.first()?.title).toBe("Umzug");
  await expect.poll(() => old.open).toBe(0);
  next.play("kitchen", "Danach", 0);
  next.emit("player_updated", "kitchen");
  await expect.poll(() => s.first()?.title).toBe("Danach");

  rows.integration_secrets = [];
  disconnect(STUB_FAMILY);
  await expect.poll(() => s.live().at(-1)).toBe(false);
  await expect.poll(() => next.open).toBe(0);
  expect(s.first().status).toBe("unavailable");
});

test("the connection is not closed for being idle while a screen is there, and is afterwards", async () => {
  shorten({ 120_000: 150 });
  const music = await house();
  const s = await settled();
  await pause(600);
  expect(music.open).toBe(1);
  expect(music.connections).toBe(1);
  s.leave();
  await expect.poll(() => music.open).toBe(0);
  await pause(700);
  expect(music.connections).toBe(1);
});

test("without players of Music Assistant there is no connection, and the first one makes it", async () => {
  const music = await server();
  music.add("kitchen");
  connectTo(music);
  const s = await screen();
  await pause(300);
  expect(music.connections).toBe(0);
  players.push(row("kitchen"));
  notify(JSON.stringify({ table: "media_players", op: "INSERT", family_id: STUB_FAMILY, new: { id: "x" }, old: null }));
  await expect.poll(() => s.live()).toEqual([true]);
  // A new name is told like any other change.
  players[0].nickname = "Herd";
  notify(JSON.stringify({ table: "media_players", op: "UPDATE", family_id: STUB_FAMILY, new: { id: "x" }, old: null }));
  await expect.poll(() => s.first()?.name).toBe("Herd");
});

test("a screen that caught a passing state is told how things are", async () => {
  const music = await house();
  const s = await settled();
  const told = s.media().length;
  music.set("kitchen", { volume_level: 90 });
  music.emit("player_updated", "kitchen");
  await pause(30);
  expect((await listPlayers(STUB_FAMILY, false)).players[0]).toMatchObject({ volume: 0.9 });
  music.set("kitchen", { volume_level: 20 });
  music.emit("player_updated", "kitchen");
  await expect.poll(() => s.media().length).toBe(told + 1);
  expect(s.first().volume).toBe(0.2);
  // One that was given what everybody has changes nothing.
  await listPlayers(STUB_FAMILY, false);
  await pause(400);
  expect(s.media()).toHaveLength(told + 1);
});

test("a screen whose own reading failed gets the players back", async () => {
  shorten({ 5_000: 100 });
  const music = await house();
  const s = await settled();
  const told = s.media().length;
  music.emit("queue_time_updated", "kitchen");
  await pause(30);
  music.mute.add("players/all");
  expect((await listPlayers(STUB_FAMILY, false)).players[0].status).toBe("unavailable");
  music.mute.clear();
  await expect.poll(() => s.media().length).toBe(told + 1);
  expect(s.first().status).toBe("playing");
  expect(s.live()).toEqual([true]);
});

test("a login removed while a request still had it does not leave a connection", async () => {
  const music = await house();
  const s = await settled();
  let go = () => {};
  hold = new Promise((resolve) => (go = resolve));
  const late = listPlayers(STUB_FAMILY, false);
  await pause(50);
  rows.integration_secrets = [];
  disconnect(STUB_FAMILY);
  await expect.poll(() => music.open).toBe(0);
  // Without a login there is nothing to try again.
  await pause(100);
  const asked = databaseReads;
  await pause(700);
  expect(databaseReads).toBe(asked);
  go();
  await late;
  await expect.poll(() => music.connections).toBe(2);
  await expect.poll(() => music.open).toBe(0);
  await pause(800);
  expect(music.connections).toBe(2);
  expect(s.live()).toEqual([true, false]);
});

test("players without their queues are not told, but read again, with the change to the queue", async () => {
  shorten({ 5_000: 100 });
  const music = await house();
  const s = await settled();
  const told = s.media().length;
  music.mute.add("player_queues/all");
  music.set("kitchen", { volume_level: 60 });
  music.emit("queue_items_updated", "kitchen");
  await pause(900);
  expect(s.media()).toHaveLength(told);
  music.mute.clear();
  await expect.poll(() => s.media().length).toBe(told + 1);
  expect(s.first()).toMatchObject({ volume: 0.6, capabilities: expect.arrayContaining(["queue"]) });
  expect(s.media().at(-1).queues).toEqual(["row-kitchen"]);
  expect(s.live()).toEqual([true]);
});

test("readings that fail go on being tried, one at a time and with a wait between", async () => {
  shorten({ 5_000: 100 });
  const music = await house();
  const s = await settled();
  const { reads } = music;
  music.mute.add("players/all");
  music.emit("player_updated", "kitchen");
  await pause(2_000);
  expect(s.live()).toEqual([true, false]);
  // Each takes 100 ms to fail and is followed by a wait of 200.
  expect(music.reads - reads).toBeGreaterThan(2);
  expect(music.reads - reads).toBeLessThan(9);
  music.mute.clear();
  await expect.poll(() => s.live()).toEqual([true, false, true]);
  expect(s.first().status).toBe("playing");
  expect(music.connections).toBe(1);
  // Without a server there is nothing to read: the socket's own growing waits decide.
  await music.stop();
  servers = [];
  await pause(100);
  const asked = databaseReads;
  await pause(1_500);
  expect(databaseReads).toBe(asked);
});

/** A song in the library that plays in the kitchen. */
async function song() {
  const music = await house();
  const item = music.put("track", "Morgenlicht");
  music.current.set("kitchen", item.uri);
  return { music, item, lookups: () => music.sent("players/currently_playing_track").length };
}

test("the heart, shuffle and repeat arrive on the stream, and a song is looked up once", async () => {
  const { music, item, lookups } = await song();
  const s = await settled();
  expect(s.first()).toMatchObject({ favorite: false, shuffle: false, repeat: "off" });
  expect(s.first().capabilities).toEqual(expect.arrayContaining(["favorite", "shuffle", "repeat"]));
  expect(lookups()).toBe(1);
  expect(music.sent("players/currently_playing_track")[0]).toEqual({ player_id: "kitchen", library_only: true });

  // Somebody likes it in Music Assistant itself: one message, and no question.
  let told = s.media().length;
  item.favorite = true;
  const change = { uri: item.uri, media_type: "track", item_id: item.item_id, favorite: true, user_id: "somebody" };
  music.emit("favorite_updated", item.uri, change);
  await expect.poll(() => s.first().favorite).toBe(true);
  await pause(400);
  expect(s.media()).toHaveLength(told + 1);

  music.queues = music.queues.map((q) => ({ ...q, shuffle_enabled: true, repeat_mode: "all" }));
  music.emit("queue_updated", "kitchen");
  await expect.poll(() => s.first()).toMatchObject({ shuffle: true, repeat: "all", favorite: true });
  music.set("kitchen", { volume_level: 60 });
  music.emit("player_updated", "kitchen");
  await expect.poll(() => s.first().volume).toBe(0.6);
  expect(lookups()).toBe(1);

  // Another song is another question. It is not in the library, but has a name to like it by.
  music.current.delete("kitchen");
  music.set("kitchen", { current_media: { title: "Regen", artist: "Klavierduo Nord", media_type: "radio" } });
  music.emit("player_updated", "kitchen");
  await expect.poll(() => s.first().title).toBe("Regen");
  expect(s.first().favorite).toBe(false);
  expect(lookups()).toBe(2);
  // The news has not: no heart.
  music.set("kitchen", { current_media: { title: "Nachrichten", media_type: "radio" } });
  music.emit("player_updated", "kitchen");
  await expect.poll(() => s.first().title).toBe("Nachrichten");
  expect(s.first().favorite).toBeUndefined();
  expect(s.first().capabilities).not.toContain("favorite");

  // What the library does elsewhere reads nothing.
  told = s.media().length;
  const { reads } = music;
  const asked = databaseReads;
  music.emit("favorite_updated", "library://album/9", { ...change, uri: "library://album/9", media_type: "album" });
  music.emit("media_item_updated", item.uri);
  music.emit("media_item_deleted", "library://track/99");
  await pause(400);
  expect([music.reads, databaseReads]).toEqual([reads, asked]);
  expect(s.media()).toHaveLength(told);
});

test("a station's song brings its own cover, looked up once, and the station's stays without a sure hit", async () => {
  const music = await house();
  const plays = (title: string, artist?: string) => {
    music.set("kitchen", { current_media: { title, artist, media_type: "radio", image_url: "http://ma.local/imageproxy/station" } });
    music.emit("player_updated", "kitchen");
  };
  const cover = (proxy_id: string) => ({ metadata: { images: [{ type: "thumb", proxy_id }] } });
  music.put("track", "Seewind (Radio Edit)", { artists: [{ name: "Klavierduo Nord Tribute" }], ...cover("wrong") });
  music.put("track", "Seewind (Radio Edit)", { artists: [{ name: "Klavierduo Nord" }], ...cover("right") });
  music.put("track", "Nebel", { artists: [{ name: "Klavierduo Nord" }] });
  plays("Nachrichten");
  const s = await settled();
  const station = s.first().artworkUrl;
  expect(station).toMatch(/^\/ma\/[0-9a-f]{64}$/);
  expect(music.sent("music/search")).toEqual([]);

  plays("Seewind", "Klavierduo Nord");
  await expect.poll(() => s.first().artworkUrl).toMatch(/^\/ma\/cover\//);
  const id = Buffer.from(s.first().artworkUrl.split("/").at(-1).slice(44), "base64url").toString();
  expect(id).toBe("right");
  music.set("kitchen", { volume_level: 60 });
  music.emit("player_updated", "kitchen");
  await expect.poll(() => s.first().volume).toBe(0.6);
  expect(music.sent("music/search")).toEqual([{ search_query: "Klavierduo Nord - Seewind", media_types: ["track"], limit: 10 }]);

  // A hit without a picture, and no hit: the station's own.
  for (const title of ["Nebel", "Unbekannt"]) {
    plays(title, "Klavierduo Nord");
    await expect.poll(() => s.first()).toMatchObject({ title, artworkUrl: station });
  }
});

test("while a station plays, next and previous go through the favourite stations", async () => {
  const music = await house();
  const radio = (name: string, more: object = {}) => music.put("radio", name, { favorite: true, ...more });
  const [nord, sued] = [radio("Nord 1", { provider_mappings: [{ provider_domain: "directory", item_id: "n1" }] }), radio("Südwelle")];
  radio("Ungeliebt", { favorite: false });
  const plays = (media_item: object) => {
    music.items = [{ queue_item_id: "q", name: "x", media_item }];
    music.queues = music.queues.map((q) => ({ ...q, items: 1 }));
    music.set("kitchen", { current_media: { title: "Nachrichten", media_type: "radio" } });
    music.emit("player_updated", "kitchen");
  };
  // The same station under a directory's address and name.
  plays({ uri: "directory://radio/n1", name: "Nord Eins", provider_mappings: [{ provider_domain: "directory", item_id: "n1" }] });
  const s = await settled();
  await expect.poll(() => s.first().capabilities).toEqual(expect.arrayContaining(["next", "previous"]));
  const played = () => music.sent("player_queues/play_media").map((a) => a.media);
  const press = (kind: "next" | "previous") => operate(STUB_FAMILY, "row-kitchen", { kind });
  await press("next");
  expect(played()).toEqual([sued.uri]);
  plays(sued);
  await press("next");
  await press("previous");
  plays({ uri: "directory://radio/other", name: "Ganz anders" });
  await press("previous");
  expect(played()).toEqual([sued.uri, nord.uri, nord.uri, sued.uri]);
  expect(music.sent("music/radios/library_items")).toHaveLength(1);
  expect(music.calls.filter((c) => c.startsWith("players/cmd/"))).toEqual([]);

  // One favourite is none to change to; the news of it arrives by itself.
  sued.favorite = false;
  music.emit("favorite_updated", sued.uri, { uri: sued.uri, media_type: "radio", item_id: sued.item_id, favorite: false, user_id: "somebody" });
  await expect.poll(() => s.first().capabilities).not.toContain("next");
  await expect(press("next")).rejects.toThrow();
});

test("a slow search for a station's cover holds nothing up", async () => {
  const music = await house();
  music.put("track", "Seewind", { artists: [{ name: "Duo" }], metadata: { images: [{ type: "thumb", proxy_id: "right" }] } });
  music.set("kitchen", { current_media: { title: "Seewind", artist: "Duo", media_type: "radio" } });
  const waiting: (() => void)[] = [];
  music.hold = (command) => (command === "music/search" ? new Promise((r) => waiting.push(r)) : undefined);
  const s = await settled();
  expect(s.first()).toMatchObject({ title: "Seewind" });
  expect(s.first().artworkUrl).toBeUndefined();
  waiting[0]();
  await expect.poll(() => s.first().artworkUrl).toMatch(/^\/ma\/cover\//);
});

test("a slow answer about the heart holds nothing up, and is told when it is there", async () => {
  const { music, item } = await song();
  item.favorite = true;
  const waiting: (() => void)[] = [];
  music.hold = (command) => (command === "players/currently_playing_track" ? new Promise((r) => waiting.push(r)) : undefined);
  const s = await settled();
  expect(s.first().title).toBe("Morgenlicht");
  expect(s.first().favorite).toBeUndefined();
  expect(waiting).toHaveLength(1);
  waiting[0]();
  await expect.poll(() => s.first().favorite).toBe(true);
});

test("speakers that play together are named with the one that leads them", async () => {
  const music = await house();
  music.add("bath");
  music.add("office");
  players.push(row("bath"), row("office"));
  const s = await settled();
  const of = (id: string) => s.media().at(-1).players.find((p: { id: string }) => p.id === "row-" + id);
  expect(of("kitchen").group).toBeUndefined();
  music.set("kitchen", { group_members: ["kitchen", "bath"] });
  music.set("bath", { synced_to: "kitchen" });
  music.emit("player_updated", "bath");
  const group = { leader: "row-kitchen", members: ["row-kitchen", "row-bath"] };
  await expect.poll(() => of("bath").group).toEqual(group);
  expect(of("kitchen").group).toEqual(group);
  expect(of("office").group).toBeUndefined();
  // The leader has the queue, and its order with it.
  expect(of("bath").capabilities).not.toContain("shuffle");
});

test("a speaker that goes silent but never says so can be unmuted again", async () => {
  const music = await house();
  music.set("kitchen", { supported_features: ["volume_set", "volume_mute"], volume_muted: false });
  const s = await settled();
  const asked = async () => (await listPlayers(STUB_FAMILY, false)).players[0];
  const mute = (muted: boolean) => operate(STUB_FAMILY, "row-kitchen", { kind: "setMuted", muted });

  await mute(true);
  expect(await asked()).toMatchObject({ muted: true });
  await expect.poll(() => s.first()).toMatchObject({ muted: true });
  // Neither a change of something else nor another reading makes it forget.
  music.set("kitchen", { volume_level: 40 });
  music.emit("player_updated", "kitchen");
  await expect.poll(() => s.first()).toMatchObject({ muted: true, volume: 0.4 });

  await mute(false);
  expect(await asked()).toMatchObject({ muted: false });
  await expect.poll(() => s.first()).toMatchObject({ muted: false });
});

test("a speaker that reports its mute is believed when somebody ends it elsewhere", async () => {
  const music = await house();
  music.set("kitchen", { supported_features: ["volume_set", "volume_mute"], volume_muted: false });
  const s = await settled();
  await operate(STUB_FAMILY, "row-kitchen", { kind: "setMuted", muted: true });
  // It says so a moment later.
  music.set("kitchen", { volume_muted: true });
  music.emit("player_updated", "kitchen");
  await pause(400);
  expect(s.first()).toMatchObject({ muted: true });
  music.set("kitchen", { volume_muted: false });
  music.emit("player_updated", "kitchen");
  await expect.poll(() => s.first()).toMatchObject({ muted: false });
});
