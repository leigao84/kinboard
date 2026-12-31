import { createHash } from "node:crypto";
import { z } from "zod";
import { maPlayer, maConfig, stateFromMa, type Speaker } from "../drivers/music-assistant";
import { getStoredSecrets } from "@/lib/integration-secrets";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import type { MediaPlayer } from "@/types/database";
import { connection, drop, type MusicSocket } from "./socket";
import { handle, itemOf, pictureOf, thumbOf, uri } from "./handles";
import { Denied } from "./errors";
import { favoritePlaying, queueDetails, runLibrary } from "./library";
import { neighbour, stationOf } from "./stations";
import type { Operation, ScreenOperation } from "./protocol";
import type { Capability, BrowseNode, RepeatMode } from "../types";

/** The address as somebody types or pastes it: `music.local:8095`, or the server's own page with `/#/home`. */
export function serverOrigin(typed: string) {
  const text = typed.trim();
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : "http://" + text;
  if (!URL.canParse(url)) return;
  const u = new URL(url);
  return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password ? u.origin : undefined;
}
export const credentials = z.object({
  url: z.url().refine((value) => {
    const u = new URL(value);
    return (
      ["http:", "https:"].includes(u.protocol) &&
      !u.username &&
      !u.password &&
      u.pathname === "/" &&
      !u.search &&
      !u.hash
    );
  }),
  token: z.string().trim().min(1).max(4096),
});
export async function nativeSocket(family: string) {
  const login = credentials.safeParse(await getStoredSecrets(family, SETTINGS_KEYS.musicAssistant));
  // A request that still had the old login may have connected again after it was removed.
  if (!login.success) {
    drop(family);
    throw login.error;
  }
  return connection(family, login.data);
}
export function speakers(data: unknown) {
  return z
    .array(z.unknown())
    .parse(data)
    .flatMap((raw) => {
      const parsed = maPlayer.safeParse(raw);
      return parsed.success && parsed.data.enabled ? [parsed.data] : [];
    });
}
export { Denied, Unavailable } from "./errors";
/**
 * The configured players this caller may see. What a player's group can take
 * along decides the rest: a group needs all its members, a member the leader
 * or group it is really in. A group that is idle says nothing about its
 * members, which play on their own.
 *
 * An assistant only gets a player when everything it would move is shared with
 * it too. The family's own screens keep a chosen speaker in any case, marked
 * `partial` when the group reaches past the chosen ones.
 */
export function allowedPlayers(rows: MediaPlayer[], all: Speaker[], assistant: boolean) {
  const selected = new Map<string, MediaPlayer>();
  for (const row of rows) {
    const config = maConfig.safeParse(row.config);
    if (row.driver === "music_assistant" && config.success && (!assistant || config.data.mcp))
      selected.set(config.data.player_id, row);
  }
  const live = new Map(all.map((p) => [p.player_id, p]));
  const needs = new Map<string, Set<string>>(all.map((p) => [p.player_id, new Set<string>()]));
  for (const p of all) {
    const needed = needs.get(p.player_id)!;
    for (const id of [...p.group_members, ...p.static_group_members, p.synced_to, p.active_group])
      if (id) needed.add(id);
    // A link only the leader reports. A group player lists its members while idle, too.
    if (p.type !== "group" || ["playing", "paused"].includes(p.playback_state ?? p.state ?? ""))
      for (const id of p.group_members) needs.get(id)?.add(p.player_id);
  }
  function complete(start: string) {
    const seen = new Set([start]);
    for (const id of seen) {
      if (!selected.has(id) || !live.has(id)) return false;
      for (const next of needs.get(id)!) seen.add(next);
    }
    return true;
  }
  return all.flatMap((p) => {
    const row = selected.get(p.player_id);
    if (!row) return [];
    const partial = !complete(p.player_id);
    return partial && assistant ? [] : [{ p, row, partial }];
  });
}
/** An id of Music Assistant's own image proxy, whatever address the server calls itself. */
const proxied = /\/imageproxy\/([A-Za-z0-9_-]{1,256})$/;
function proxiedImage(p: Speaker) {
  const raw = p.current_media?.image_url;
  if (!raw || !URL.canParse(raw, "http://server")) return;
  return proxied.exec(new URL(raw, "http://server").pathname)?.[1];
}
export function picture(p: Speaker) {
  const id = proxiedImage(p);
  return id && "/ma/" + createHash("sha256").update(id).digest("hex");
}
const queueInfo = z.object({
  queue_id: z.string(),
  available: z.boolean(),
  items: z.number(),
  active: z.boolean(),
  current_index: z.number().nullish(),
  last_locked_index: z.number().nullish(),
  ended: z.boolean().nullish(),
  shuffle_enabled: z.boolean().nullish(),
  repeat_mode: z.string().nullish(),
  is_dynamic: z.boolean().nullish(),
});
export function availableQueues(data: unknown) {
  const rows = Array.isArray(data)
    ? data.flatMap((raw) => {
        const parsed = queueInfo.safeParse(raw);
        return parsed.success ? [parsed.data] : [];
      })
    : [];
  return new Map(rows.filter((q) => q.available).map((q) => [q.queue_id, q]));
}
/** Who has the queue it plays: a group player before the speaker that leads for it. */
const leaderOf = (p: Speaker) => p.active_group || p.synced_to || p.player_id;
const REPEAT: readonly string[] = ["off", "all", "one"] satisfies RepeatMode[];
/** How the queue goes on, if that can be changed: a dynamic one mixes by itself and refuses. */
function orderOf(queue?: z.infer<typeof queueInfo>) {
  if (!queue?.items || queue.is_dynamic || queue.shuffle_enabled == null || !REPEAT.includes(queue.repeat_mode ?? "")) return;
  return { shuffle: queue.shuffle_enabled, repeat: queue.repeat_mode as RepeatMode };
}
export function nativeStates(
  allowed: ReturnType<typeof allowedPlayers>,
  queues: ReturnType<typeof availableQueues>,
) {
  return allowed.map(({ p, row, partial }) => {
    const queue = queues.get(p.player_id);
    const targets = allowed.flatMap(({ p: other, row: dest, partial: beyond }) => {
      if (other === p || partial || beyond || !other.available || other.synced_to || other.active_group) return [];
      const group =
        p.can_group_with.includes(other.player_id) &&
        !other.group_members.some((id) => id !== other.player_id) &&
        !other.static_group_members.length;
      return [
        {
          id: dest.id,
          name: dest.nickname,
          group,
          transfer:
            !!queue?.active &&
            queue.items > 0 &&
            queues.has(other.player_id) &&
            !p.group_members.includes(other.player_id),
        },
      ];
    });
    const station = p.current_media?.media_type === "radio" && (queue?.items ?? 0) <= 1;
    const state = stateFromMa(p, targets, picture(p), !!queue, partial, { order: orderOf(queue), station });
    // Nothing lined up: play would do nothing.
    if (state.status === "idle" && queue && !queue.items && (!p.active_source || p.active_source === p.player_id))
      state.capabilities = state.capabilities.filter((cap) => cap !== "transport");
    const together = allowed.filter((d) => d.p.available && leaderOf(d.p) === leaderOf(p));
    if (together.length > 1 && state.status !== "unavailable")
      state.group = {
        leader: allowed.find((d) => d.p.player_id === leaderOf(p))?.row.id,
        members: together.filter((d) => d.p.type !== "group").map((d) => d.row.id),
      };
    return {
      p, row, queue, state,
      /** A station of its own queue: next and previous change the station (stations.ts). */
      tuned: station && state.capabilities.includes("queue") && ["playing", "paused"].includes(state.status),
    };
  });
}
export function artworkTarget(
  socket: MusicSocket,
  family: string,
  rowId: string,
  speaker: Speaker,
  src: string,
) {
  const origin = socket.config.url;
  const signed = /^\/ma\/(thumb|cover)\/(.+)$/.exec(src);
  if (signed) {
    const id = pictureOf(socket, family, rowId, signed[2]);
    return new URL("/imageproxy/" + encodeURIComponent(id) + (signed[1] === "cover" ? "?size=512" : "?size=160"), origin);
  }
  if (picture(speaker) !== src) throw new Denied();
  // Only the id is taken over: the server may announce itself under another address.
  return new URL("/imageproxy/" + encodeURIComponent(proxiedImage(speaker)!) + "?size=512", origin);
}
const libraryItem = z.object({
  metadata: z.unknown().optional(),
  uri,
  name: z.string(),
  media_type: z.string(),
  artists: z.array(z.object({ name: z.string() })).optional(),
});
const queueItem = z.object({
  queue_item_id: z.string(),
  name: z.string(),
  duration: z.number().nullish().catch(null),
  image: z.unknown().optional(),
  media_item: z
    .looseObject({ name: z.string(), artists: z.array(z.looseObject({ name: z.string() })).nullish() })
    .nullish()
    .catch(null),
});
const QUEUE_PAGE = 100;
export async function runNative(
  socket: MusicSocket,
  family: string,
  players: ReturnType<typeof nativeStates>,
  id: string,
  op: Operation | ScreenOperation,
) {
  const current = players.find((x) => x.row.id === id);
  if (!current) throw new Denied();
  const { p, state } = current;
  const player_id = p.player_id;
  const queue_id = player_id;
  const requireCap = (cap: Capability) => {
    if (!state.capabilities.includes(cap)) throw new Denied();
  };
  const command = async (name: string, args: object = {}) => {
    await socket.call("players/cmd/" + name, { player_id, ...args });
    return { ok: true };
  };
  const edit = async (name: string, args: object = {}) => {
    await socket.call("player_queues/" + name, { queue_id, ...args });
    return { ok: true };
  };
  switch (op.kind) {
    case "browse": {
      requireCap(op.query ? "search" : op.favorite ? "favorites" : "browse");
      const result = op.query
        ? Object.values(
            z
              .record(z.string(), z.unknown())
              .parse(await socket.call("music/search", { search_query: op.query, limit: 15 })),
          ).flat()
        : z.array(z.unknown()).parse(
            await socket.call("music/" + (op.category ?? "tracks") + "/library_items", {
              limit: 50,
              offset: op.offset ?? 0,
              ...(op.favorite ? { favorite: true } : {}),
            }),
          );
      const nodes: BrowseNode[] = result.flatMap((raw) => {
        const parsed = libraryItem.safeParse(raw);
        if (!parsed.success) return [];
        const it = parsed.data;
        return [
          {
            id: handle(socket, family, it.uri),
            type: it.media_type,
            artworkUrl: thumbOf(socket, family, id, it.metadata),
            title: [it.name, it.artists?.map((a) => a.name).join(", ")].filter(Boolean).join(" · "),
            playable: true,
            expandable: false,
          },
        ];
      });
      return { nodes, more: !op.query && result.length === 50 };
    }
    case "playMedia":
    case "add": {
      requireCap(op.kind === "add" ? "queue" : "browse");
      const media = itemOf(socket, family, op.kind === "add" ? op.item : op.contentId).uri;
      return edit("play_media", { media, option: op.kind === "add" ? "add" : "replace" });
    }
    case "recent":
    case "library":
    case "open":
      requireCap("browse");
      return runLibrary(socket, family, id, op);
    case "search":
      requireCap("search");
      return runLibrary(socket, family, id, op);
    // A favourite is the library's, whatever this player does.
    case "favorite":
      return runLibrary(socket, family, id, op);
    case "favoritePlaying":
      if (!state.title || !["playing", "paused"].includes(state.status)) throw new Denied();
      return favoritePlaying(socket, player_id, op.on);
    case "start": {
      requireCap(op.mode === "now" ? "browse" : "queue");
      const media = itemOf(socket, family, op.item);
      const from = op.from === undefined ? undefined : itemOf(socket, family, op.from);
      if (from && (op.mode !== "now" || from.type !== "track" || !["album", "playlist"].includes(media.type)))
        throw new Denied();
      return edit("play_media", {
        media: media.uri,
        option: { now: "replace", next: "next", end: "add" }[op.mode],
        ...(from ? { start_item: from.uri } : {}),
        ...(op.shuffle === undefined ? {} : { shuffle: op.shuffle }),
      });
    }
    case "shuffle":
      requireCap("shuffle");
      return edit("shuffle", { shuffle_enabled: op.on });
    case "repeat":
      requireCap("repeat");
      return edit("repeat", { repeat_mode: op.mode });
    case "upNext":
    case "queue": {
      requireCap("queue");
      // From the song that is playing: what was played is history.
      const at = current.queue?.ended ? undefined : (current.queue?.current_index ?? undefined);
      const offset = at ?? 0;
      const locked = at === undefined ? -1 : Math.max(at, current.queue?.last_locked_index ?? at);
      const items = z
        .array(queueItem)
        .parse(await socket.call("player_queues/items", { queue_id, limit: QUEUE_PAGE, offset }));
      return {
        items: items.map(({ queue_item_id, name, media_item, ...more }, i) => ({
          queue_item_id,
          name: media_item?.name || name,
          artist: media_item?.artists?.map((a) => a.name).join(", ") || undefined,
          current: offset + i === at,
          // Music Assistant refuses to move or remove what plays or is lined up already.
          locked: offset + i <= locked,
          ...(op.kind === "upNext" ? queueDetails(socket, family, id, { media_item, ...more }) : {}),
        })),
        remaining: Math.max(0, (current.queue?.items ?? 0) - offset - items.length),
      };
    }
    case "move":
      requireCap("queue");
      return edit("move_item", { queue_item_id: op.item, pos_shift: op.shift });
    case "remove":
      requireCap("queue");
      return edit("delete_item", { item_id_or_index: op.item });
    case "clear":
      requireCap("queue");
      return edit("clear");
    case "group":
    case "transfer": {
      requireCap(op.kind);
      const target = players.find((x) => x.row.id === op.target);
      if (!target || !state.targets?.find((t) => t.id === op.target)?.[op.kind]) throw new Denied();
      if (op.kind === "group")
        return command("group", { player_id: target.p.player_id, target_player: player_id });
      await socket.call("player_queues/transfer", {
        source_queue_id: queue_id,
        target_queue_id: target.p.player_id,
        auto_play: true,
      });
      return { ok: true };
    }
    case "ungroup":
      requireCap("ungroup");
      return command("ungroup");
    case "power":
      requireCap("power");
      return command("power", { powered: op.on });
    case "setMuted":
      requireCap("mute");
      return command("volume_mute", { muted: op.muted });
    case "setVolume":
      requireCap("volume");
      return command("volume_set", { volume_level: Math.round(op.volume * 100) });
    case "seek":
      requireCap("seek");
      if (op.position > (state.duration ?? 0)) throw new Denied();
      return command("seek", { position: Math.floor(op.position) });
    case "play":
    case "pause":
    case "playPause":
      requireCap("transport");
      return command(op.kind === "playPause" ? "play_pause" : op.kind);
    case "next":
    case "previous": {
      requireCap(op.kind);
      if (!current.tuned) return command(op.kind);
      const [list, items] = await Promise.all([
        socket.stations.all(),
        socket.call("player_queues/items", { queue_id, limit: 1, offset: current.queue?.current_index ?? 0 }),
      ]);
      const playing = z.array(z.object({ media_item: z.unknown() })).safeParse(items).data?.[0]?.media_item;
      const to = neighbour(list, stationOf(playing), op.kind === "next" ? 1 : -1);
      if (!to) throw new Denied();
      return edit("play_media", { media: to.uri, option: "replace" });
    }
    default:
      requireCap(op.kind);
      return command(op.kind);
  }
}
