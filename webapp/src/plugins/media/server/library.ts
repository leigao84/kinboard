import { z } from "zod";
import type { MusicAnswers, MusicCategory, MusicNode, MusicPage } from "../types";
import { Denied } from "./errors";
import { handle, itemOf, thumbOf, uri } from "./handles";
import { bestFirst, eachOnce, isCalled, lacksStations } from "./hits";
import type { ScreenOperation } from "./protocol";
import { trackOf } from "./songs";
import type { MusicSocket } from "./socket";

const PAGE = 50;
const RECENT = 20;
/** Per kind, while everything is searched. */
const HITS = 5;
/** Asked for per kind, so that the best of them can come first and stations listed twice leave enough. */
const ASKED = 25;
const TYPES = { tracks: "track", albums: "album", artists: "artist", playlists: "playlist", radios: "radio" } as const;
const CATEGORIES = Object.keys(TYPES) as MusicCategory[];

const text = z.string().nullish().catch(null);
const number = z.number().nullish().catch(null);
const media = z.object({
  uri,
  name: z.string().min(1),
  version: text,
  media_type: z.enum(["track", "album", "artist", "playlist", "radio"]),
  favorite: z.boolean().nullish().catch(null),
  is_playable: z.boolean().nullish().catch(null),
  available: z.boolean().nullish().catch(null),
  metadata: z.unknown().optional(),
  image: z.unknown().optional(),
  year: number,
  duration: number,
  track_number: number,
  disc_number: number,
  owner: text,
  artists: z.array(z.object({ name: z.string(), uri: text })).nullish().catch(null),
  album: z.object({ name: z.string(), uri: text, image: z.unknown().optional(), metadata: z.unknown().optional() }).nullish().catch(null),
});

/** `liked`: the listing knows the favourites, and leaves out what is none. */
function nodeOf(socket: MusicSocket, family: string, rowId: string, raw: unknown, liked = true): MusicNode | undefined {
  const it = media.safeParse(raw).data;
  if (!it) return;
  const link = (value?: string | null) => (uri.safeParse(value).success ? handle(socket, family, value!) : undefined);
  return {
    id: handle(socket, family, it.uri),
    type: it.media_type,
    title: it.version ? `${it.name} (${it.version})` : it.name,
    artist: it.artists?.map((a) => a.name).join(", ") || undefined,
    album: it.album?.name,
    year: it.year || undefined,
    duration: it.duration || undefined,
    track: it.track_number || undefined,
    disc: it.disc_number || undefined,
    owner: it.owner || undefined,
    artworkUrl: thumbOf(socket, family, rowId, it.image, it.metadata, it.album?.image, it.album?.metadata),
    favorite: liked ? it.favorite === true : undefined,
    playable: it.is_playable !== false && it.available !== false,
    openable: ["album", "artist", "playlist"].includes(it.media_type),
    albumId: link(it.album?.uri),
    artistId: link(it.artists?.[0]?.uri),
  };
}

type LibraryOperation = Extract<ScreenOperation, { kind: "recent" | "library" | "search" | "open" | "favorite" }>;
export async function runLibrary(socket: MusicSocket, family: string, rowId: string, op: LibraryOperation) {
  const nodes = (list: unknown[], liked?: boolean) => list.flatMap((raw) => nodeOf(socket, family, rowId, raw, liked) ?? []);
  const list = async (command: string, args: object) =>
    z.array(z.unknown()).parse(await socket.call("music/" + command, args));
  /** One more than is shown says whether there is another page. */
  const page = async (command: string, args: object, offset = 0, size = PAGE): Promise<MusicPage> => {
    const found = await list(command, { ...args, limit: size + 1, offset });
    return { nodes: nodes(found.slice(0, size)), more: found.length > size };
  };

  switch (op.kind) {
    case "recent": {
      // What somebody chose, an album rather than each of its songs, and also when it was not heard to the end.
      const found = await list("recently_played_items", {
        limit: RECENT,
        media_types: Object.values(TYPES),
        user_initiated_only: true,
        fully_played_only: false,
      });
      return { nodes: nodes(found, false) } satisfies MusicAnswers["recent"];
    }
    case "library":
      return page(op.category + "/library_items", op.favorite ? { favorite: true } : {}, op.offset);
    case "search": {
      const size = op.category ? PAGE : HITS;
      const wanted = op.category ? [op.category] : CATEGORIES;
      const find = async (search_query: string, categories: MusicCategory[]) => {
        const found = await socket.call("music/search", {
          search_query,
          media_types: categories.map((c) => TYPES[c]),
          limit: op.category ? PAGE + 1 : ASKED,
        });
        const results = z.record(z.string(), z.unknown()).parse(found);
        // Music Assistant calls the stations "radio" here.
        return (category: MusicCategory) =>
          nodes(z.array(z.unknown()).safeParse(results[category === "radios" ? "radio" : category]).data ?? []);
      };
      const [found, { services, noStations }] = await Promise.all([find(op.query, wanted), searched(socket)]);
      let stations = wanted.includes("radios") ? found("radios") : [];
      // For "1 live" a directory finds "WDR 1 LIVE" at best, and "1LIVE" only for "1live".
      const joined = op.query.replace(/\s+/g, "");
      if (wanted.includes("radios") && joined !== op.query && !stations.some((node) => isCalled(node, op.query)))
        stations = stations.concat(await find(joined, ["radios"]).then((again) => again("radios"), () => []));
      const groups = wanted.flatMap((category) => {
        const hits = bestFirst(op.query, category === "radios" ? eachOnce(stations) : found(category));
        // A search has one page; "more" is what asking for this kind alone would add.
        const group = { category, nodes: hits.slice(0, size), more: !op.category && hits.length > size };
        return hits.length ? [group] : [];
      });
      // The kind that has something called exactly that comes first.
      const called = (group: MusicPage) => Number(group.nodes.some((node) => isCalled(node, op.query)));
      groups.sort((a, b) => called(b) - called(a));
      return {
        groups,
        services,
        noStations: noStations && wanted.includes("radios") && !stations.length,
      } satisfies MusicAnswers["search"];
    }
    case "open": {
      const { type, at } = itemOf(socket, family, op.item);
      const part = op.part;
      if (type !== "artist") {
        const tracks = { album: "albums/album_tracks", playlist: "playlists/playlist_tracks" }[type];
        if (!tracks || part === "albums") throw new Denied();
        if (part) return { tracks: await page(tracks, at, op.offset) } satisfies MusicAnswers["open"];
        const [item, first] = await Promise.all([socket.call(`music/${type}s/get`, at), page(tracks, at)]);
        return { item: nodeOf(socket, family, rowId, item), tracks: first } satisfies MusicAnswers["open"];
      }
      const albums = (offset?: number) =>
        page("artists/artist_albums", { ...at, sort_field: "release_date", sort_direction: "desc" }, offset);
      const top = async (size: number) => ({ ...(await page("artists/top_tracks", at, 0, size)), popular: true });
      if (part === "albums") return { albums: await albums(op.offset) } satisfies MusicAnswers["open"];
      if (part === "tracks") {
        const all = await page("artists/artist_tracks", at, op.offset);
        // Not every service lists all songs of an artist: then the best known have to do.
        const tracks = all.nodes.length || op.offset ? all : { ...(await top(2 * PAGE)), more: false };
        return { tracks } satisfies MusicAnswers["open"];
      }
      const [item, best, theirs] = await Promise.all([
        socket.call("music/artists/get", at),
        top(HITS),
        albums(),
      ]);
      // Own files have no best known songs.
      const tracks = best.nodes.length ? best : await page("artists/artist_tracks", at, 0, HITS);
      return { item: nodeOf(socket, family, rowId, item), tracks, albums: theirs } satisfies MusicAnswers["open"];
    }
    case "favorite": {
      const { uri: item, type: media_type, at } = itemOf(socket, family, op.item);
      if (op.on) await socket.call("music/favorites/add_item", { item });
      else {
        const library_item_id = at.provider_instance_id_or_domain === "library"
          ? at.item_id
          : libraryItem.parse(await socket.call("music/get_library_item", { media_type, ...at }))?.item_id;
        // Not in the library, so it is no favourite either.
        if (library_item_id) await socket.call("music/favorites/remove_item", { media_type, library_item_id });
      }
      return { ok: true } satisfies MusicAnswers["favorite"];
    }
  }
}
const libraryItem = z.object({ item_id: z.coerce.string() }).nullable();

const providers = z.array(
  z.object({
    name: z.string(),
    domain: text,
    available: z.boolean(),
    is_streaming_provider: z.boolean().nullish(),
    supported_features: z.array(z.string()),
  }),
);
/** The services a search reaches beside the own library, by name, and whether none has stations. Every account may ask that. */
async function searched(socket: MusicSocket) {
  const all = providers.safeParse(await socket.services().catch(() => null)).data ?? [];
  const services = all.filter((p) => p.available && p.is_streaming_provider && p.supported_features.includes("search"));
  return { services: [...new Set(services.map((p) => p.name))], noStations: lacksStations(all.map((p) => p.domain)) };
}

/** The heart of what plays. The answer names the song: on a station it was looked up, and may be another recording. */
export async function favoritePlaying(socket: MusicSocket, player_id: string, on: boolean): Promise<MusicAnswers["favoritePlaying"]> {
  const now = async () => trackOf(await socket.call("players/currently_playing_track", { player_id, library_only: true }));
  if (on) await socket.call("players/add_currently_playing_to_favorites", { player_id });
  const track = await now();
  const song = track ? { title: track.title, artist: track.artist } : undefined;
  if (on) return { ok: true, favorite: track?.favorite ?? true, song };
  if (track?.libraryId && track.favorite)
    await socket.call("music/favorites/remove_item", { media_type: "track", library_item_id: track.libraryId });
  return { ok: true, favorite: false, song };
}

/** What the queue's page shows of an entry beside its name. */
export function queueDetails(
  socket: MusicSocket,
  family: string,
  rowId: string,
  entry: { media_item?: unknown; image?: unknown; duration?: number | null },
) {
  const node = nodeOf(socket, family, rowId, entry.media_item, false);
  return {
    duration: entry.duration || undefined,
    artworkUrl: thumbOf(socket, family, rowId, entry.image) ?? node?.artworkUrl,
    node,
  };
}
