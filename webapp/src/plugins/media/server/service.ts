import { createAdminClient } from "@/lib/db/server";
import type { MediaPlayer } from "@/types/database";
import {
  availableQueues,
  allowedPlayers,
  nativeSocket,
  nativeStates,
  runNative,
  speakers,
  Denied,
  Unavailable,
} from "./native";
import { muteSent, withHeldMutes } from "./held-mutes";
import { musicError, watchers } from "./socket";
import { liveHomeDeps } from "@/lib/home/live";
import { runHomeAction } from "@/lib/home/devices";
import { haCommand, stateFromHaEntity } from "../drivers/home-assistant";
import { maConfig } from "../drivers/music-assistant";
import { thumbOf } from "./handles";
import { largeArtwork } from "@/components/media/artwork-src";
import { action, read, type Operation, type ScreenOperation } from "./protocol";
import type { Capability, MediaPlayerState } from "../types";
import { z } from "zod";

export async function configured(family: string) {
  const { data, error } = await createAdminClient().from("media_players").select("*").eq("family_id", family);
  if (error) throw new Unavailable("Cannot load players");
  return (data as MediaPlayer[]).filter((row) => row.family_id === family);
}
async function roomNames(family: string) {
  const { data } = await createAdminClient().from("rooms").select("id, name").eq("family_id", family);
  return new Map((data ?? []).map((room) => [room.id, room.name]));
}
type Actor = { tokenId: string; name: string };
export async function nativeView(family: string, rows: MediaPlayer[], assistant: boolean, fresh = false) {
  const socket = await nativeSocket(family);
  const [data, queueData] = await Promise.all([socket.players(fresh), socket.queues(fresh).catch(() => undefined)]);
  const all = withHeldMutes(family, socket.serverId, speakers(data));
  const matching = rows.filter(
    (row) => row.family_id === family && maConfig.safeParse(row.config).data?.server_id === socket.serverId,
  );
  const devices = nativeStates(allowedPlayers(matching, all, assistant), availableQueues(queueData));
  const tuned = devices.filter((d) => d.tuned);
  if (tuned.length && (await socket.stations.several())) for (const { state } of tuned) state.capabilities.push("next", "previous");
  return {
    socket,
    /** Without the queues the players are there, but not all their controls. */
    complete: queueData !== undefined,
    devices,
  };
}
function haId(row: MediaPlayer) {
  const id = (row.config as { entity_id?: string })?.entity_id;
  return row.driver === "home_assistant" && typeof id === "string" && /^media_player\.[a-z0-9_]+$/.test(id)
    ? id
    : "";
}
async function homeView(family: string, rows: MediaPlayer[]) {
  const catalog = new Set((await liveHomeDeps.catalogueEntities(family)).map((e) => e.entityId));
  const selected = rows.filter((r) => haId(r) && catalog.has(haId(r)));
  const states = await liveHomeDeps.getHaStates(family, selected.map(haId));
  // A group can be reported by just its leader. Propagate exclusions
  // across the group before exposing a member's metadata or controls.
  const allowed = new Set(selected.map(haId));
  const groups = selected.map((row) => {
    const id = haId(row);
    const group = z.array(z.string()).safeParse(states.get(id)?.attributes.group_members ?? []);
    if (!group.success || !states.has(id)) allowed.delete(id);
    return [id, ...(group.data ?? [])];
  });
  let size;
  do {
    size = allowed.size;
    for (const group of groups)
      if (group.some((member) => !allowed.has(member))) {
        for (const member of group) allowed.delete(member);
      }
  } while (size !== allowed.size);
  return selected.flatMap((row) => {
    const id = haId(row);
    const raw = states.get(id);
    if (!allowed.has(id)) return [];
    const state = stateFromHaEntity(
      raw
        ? { ...raw, domain: "media_player", name: row.nickname, last_changed: raw.last_changed ?? "" }
        : undefined,
    );
    return [
      {
        id: row.id,
        name: row.nickname,
        driver: row.driver,
        status: state.status,
        title: state.title,
        volume: state.volume,
        capabilities: state.capabilities.filter((c) =>
          ["transport", "volume", "mute", "power", "next", "previous"].includes(c),
        ),
      },
    ];
  });
}
export async function listPlayers(family: string, assistant: boolean) {
  const { players, ha } = await readPlayers(family, assistant);
  if (!assistant) watchers.get(family)?.answered(players);
  return { players: [...players, ...ha] };
}
/**
 * `chosen`: the family has players of Music Assistant. `devices`: what it said
 * about them, if it answered; `complete`: about their queues too.
 */
export async function readPlayers(family: string, assistant: boolean) {
  const rows = await configured(family);
  const ma = rows.filter(
    (row) => row.driver === "music_assistant" && (!assistant || maConfig.safeParse(row.config).data?.mcp),
  );
  const [view, ha, rooms] = await Promise.all([
    ma.length ? nativeView(family, rows, assistant).catch(() => null) : null,
    assistant && rows.some(haId) ? homeView(family, rows).catch(() => []) : [],
    ma.some((row) => maConfig.safeParse(row.config).data?.room_id) ? roomNames(family) : undefined,
  ]);
  if (view && !assistant)
    await Promise.all(
      view.devices.map(async ({ p, row, state }) => {
        const [favorite, images] = await Promise.all([view.socket.songs.favorite(p), view.socket.covers.of(p)]);
        state.artworkUrl = largeArtwork(thumbOf(view.socket, family, row.id, ...images)) ?? state.artworkUrl;
        state.favorite = favorite;
        if (state.favorite !== undefined && state.title) state.capabilities.push("favorite");
        else delete state.favorite;
      }),
    );
  const players = ma.flatMap((row) => {
    const device = view?.devices.find((d) => d.row.id === row.id);
    if (!device && assistant) return [];
    const state: MediaPlayerState = device?.state ?? { status: "unavailable", capabilities: [] };
    return [
      {
        id: row.id,
        name: row.nickname,
        driver: row.driver,
        room: rooms?.get(maConfig.safeParse(row.config).data?.room_id ?? ""),
        ...(assistant ? forAssistant(state) : state),
      },
    ];
  });
  return { players, ha, chosen: ma.length > 0, devices: view?.devices, complete: !!view?.complete };
}
/** What only the screens can use: an assistant is not told of it. */
const SCREENS_ONLY: Capability[] = ["shuffle", "repeat", "favorite"];
function forAssistant({ artworkUrl: _, shuffle: _s, repeat: _r, favorite: _f, group: _g, ...state }: MediaPlayerState) {
  return { ...state, capabilities: state.capabilities.filter((c) => !SCREENS_ONLY.includes(c)) };
}
function nothingSent(): never {
  throw new Unavailable();
}
/** With an `actor`, for an assistant or another client of the Integration API; without one, for the family's own screens. */
export async function operate(family: string, id: string, asked: Operation | ScreenOperation, actor?: Actor) {
  // Whatever the caller let through: the screens' own operations are not for them.
  const shared = actor && action.or(read).safeParse(asked);
  if (shared && !shared.success) throw new Denied();
  const op = shared ? shared.data : asked;
  const rows = await configured(family);
  const row = rows.find((r) => r.id === id);
  if (!row) throw new Denied();
  if (row.driver === "home_assistant" && actor) {
    const devices = await homeView(family, rows).catch(nothingSent);
    const device = devices.find((d) => d.id === id);
    if (!device) throw new Denied();
    const body = haControl(op as Operation);
    if (!device.capabilities.includes(body.cap)) throw new Denied();
    return runHomeAction(
      {
        familyId: family,
        tokenId: actor.tokenId,
        tokenName: actor.name,
        rawEntity: haId(row),
        body: { service: body.service, data: body.data },
      },
      {
        ...liveHomeDeps,
        getHaState: async (familyId, entityId) => {
          const state = await liveHomeDeps.getHaState(familyId, entityId);
          const members = z.array(z.string()).safeParse(state?.attributes.group_members ?? []);
          if (
            !members.success ||
            members.data.some(
              (member) => !devices.some((d) => d.id === rows.find((row) => haId(row) === member)?.id),
            )
          )
            throw new Denied();
          return state;
        },
      },
    );
  }
  if (row.driver !== "music_assistant" || (actor && !maConfig.safeParse(row.config).data?.mcp))
    throw new Denied();
  const { socket, devices } = await nativeView(family, rows, !!actor, true).catch(nothingSent);
  const record = async (ok: boolean) => {
    if (!actor || op.kind === "browse" || op.kind === "queue") return;
    await liveHomeDeps
      .recordAction({
        familyId: family,
        tokenId: actor.tokenId,
        tokenName: actor.name,
        entityId: "media_player." + row.id.replaceAll("-", "_"),
        entityName: row.nickname,
        domain: "media_player",
        service: op.kind,
        data: "target" in op ? { target: op.target } : {},
        ok,
        status: ok ? 200 : 502,
      })
      .catch(() => console.warn("[media] could not record the action"));
  };
  try {
    const body = await runNative(socket, family, devices, id, op);
    if (op.kind === "setMuted") {
      const player = devices.find((d) => d.row.id === id)?.p.player_id;
      if (player) muteSent(family, socket.serverId, player, op.muted);
      // Not every speaker reports it, and then no event tells the other screens.
      watchers.get(family)?.changed();
    }
    await record(true);
    return { status: 200, body: { ...body } };
  } catch (error) {
    if (error instanceof Denied) throw error;
    await record(false);
    if (musicError(error)?.sent === false) nothingSent();
    throw error;
  }
}
export function haControl(op: Operation) {
  switch (op.kind) {
    case "play":
    case "pause":
    case "stop":
    case "next":
    case "previous":
    case "setMuted":
    case "setVolume":
    case "power":
      return haCommand(op);
    default:
      throw new Denied();
  }
}
