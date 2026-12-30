"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useRealtimeStatusStore } from "@/stores/realtime-status-store";
import { useCallService, useHomeAssistantEntityStates } from "./use-home-assistant";
import { stateFromHaEntity } from "@/plugins/media/drivers/home-assistant";
import type { MediaCommand, MediaFailure, MediaPlayerReading, MediaPlayerState, MusicAnswers } from "@/plugins/media/types";
import type { ScreenOperation } from "@/plugins/media/server/protocol";
import type { MediaPlayer } from "@/types/database";

/** RFC-003 §2.3. */
const ALL_POLL_MS = 10_000;
const ACTIVE_POLL_MS = 3_000;
/** Nothing is reachable: rarer, but a server that comes back is noticed soon. */
const OFFLINE_POLL_MS = 20_000;

/** The server hears Music Assistant and passes every change on (listen-to-media.ts): a slow check behind that. */
export const LIVE_POLL_MS = 60_000;
export const useMediaLive = () => useRealtimeStatusStore((s) => s.mediaLive && s.status === "connected");

/** The HA entity a row points at. `config` is `Json`, so the cast happens here. */
export function entityIdOf(player: MediaPlayer): string {
  if (player.driver !== "home_assistant") return "";
  return String((player.config as { entity_id?: string })?.entity_id ?? "");
}

/**
 * Read every configured player, and read the one on screen more often.
 *
 * Two rates rather than one: something has to notice that a device started
 * playing, which is a slow question, while the device already on screen needs
 * volume and track changes to feel immediate. Position is not a reason to poll
 * at all — it is interpolated. RFC-003 §2.3.
 */
export function useMediaPlayerStates(
  players: MediaPlayer[],
  activeId?: string,
): Record<string, MediaPlayerState> {
  const native = players.find((p) => p.driver === "music_assistant");
  const live = useMediaLive();
  const states = useQuery({
    queryKey: ["media-states", native?.family_id],
    enabled: Boolean(native),
    queryFn: async () => {
      const response = await fetch("/api/media-players/states");
      if (!response.ok) throw new Error("unavailable");
      const { players } = (await response.json()) as { players: MediaPlayerReading[] };
      return Object.fromEntries(players.map((p) => [p.id, p]));
    },
    retry: false,
    refetchInterval: (q) =>
      // First, so that one reading that failed is not what a screen shows until the slow check.
      q.state.error || (q.state.data && Object.values(q.state.data).every((p) => p.status === "unavailable"))
        ? OFFLINE_POLL_MS
        : live
          ? LIVE_POLL_MS
          : activeId && native
            ? ACTIVE_POLL_MS
            : ALL_POLL_MS,
  });
  const allIds = useMemo(() => players.map(entityIdOf).filter(Boolean), [players]);
  const activeEntity = useMemo(() => {
    const p = players.find((x) => x.id === activeId);
    return p ? [entityIdOf(p)].filter(Boolean) : [];
  }, [players, activeId]);

  // Noticing that something started is a slow question; the device already on
  // screen needs to feel immediate. Position is not a reason to poll at all.
  const all = useHomeAssistantEntityStates(allIds, undefined, ALL_POLL_MS);
  const active = useHomeAssistantEntityStates(activeEntity, undefined, ACTIVE_POLL_MS);

  const nativeUnread = states.isLoading;
  const haUnread = all.isLoading;
  return useMemo(() => {
    const unread = (state: MediaPlayerState, waiting: boolean) =>
      waiting && state.status === "unavailable" ? { ...state, unread: true } : state;
    const byEntity = new Map((all.data ?? []).map((e) => [e.entity_id, e]));
    // The active device's fresher read wins where both exist.
    for (const e of active.data ?? []) byEntity.set(e.entity_id, e);

    const out: Record<string, MediaPlayerState> = {};
    for (const p of players) {
      out[p.id] =
        p.driver === "music_assistant"
          ? (!states.isError && states.data?.[p.id]) || unread({ status: "unavailable", capabilities: [] }, nativeUnread)
          : unread(stateFromHaEntity(byEntity.get(entityIdOf(p))), haUnread);
    }
    return out;
  }, [players, all.data, active.data, states.data, states.isError, nativeUnread, haUnread]);
}

/**
 * Issue a command.
 *
 * Errors are returned to the caller rather than surfaced here: the card shows a
 * quiet inline mark and rolls its optimistic state back. A modal on a wall
 * display nobody is standing at is worse than the failed tap. RFC-003 §8.
 */
export async function playerRequest(id: string, operation: unknown, signal?: AbortSignal) {
  const response = await fetch(`/api/media-players/${id}/command`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(operation),
    signal,
  });
  if (!response.ok) {
    const { error } = ((await response.json().catch(() => null)) ?? {}) as { error?: string };
    throw new MediaRequestError(REASONS.find((reason) => reason === error) ?? "unavailable");
  }
  return response.json();
}
const REASONS: readonly MediaFailure[] = ["not_allowed", "song_unknown", "not_found"];
/** Why a player did not do it, for the screens that have a sentence for each reason. */
export class MediaRequestError extends Error {
  constructor(readonly reason: MediaFailure) {
    super("media command failed");
  }
}
export const mediaFailure = (error: unknown): MediaFailure =>
  error instanceof MediaRequestError ? error.reason : "unavailable";

/** The operations of Music Assistant only the screens have, with their answers' types. */
export function musicRequest<K extends keyof MusicAnswers>(
  id: string,
  operation: Extract<ScreenOperation, { kind: K }>,
  signal?: AbortSignal,
): Promise<MusicAnswers[K]> {
  return playerRequest(id, operation, signal);
}

export function useMediaCommand() {
  const qc = useQueryClient();
  const native = useMutation({
    mutationFn: ({ id, command }: { id: string; command: MediaCommand }) => playerRequest(id, command),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["media-states"] }),
  });
  const { mutateAsync, isPending } = useCallService();

  const run = async (player: MediaPlayer, command: MediaCommand) => {
    if (player.driver === "music_assistant")
      return void (await native.mutateAsync({ id: player.id, command }));
    const entity_id = entityIdOf(player);
    if (!entity_id) throw new Error("player has no entity_id");

    // HAServiceCall (src/types/home-assistant.ts) nests extra fields under
    // `service_data`, not at the top level — every other convenience hook in
    // use-home-assistant.ts (useMediaPlayerControl, useVacuumCommand, ...)
    // follows that shape, so this does too.
    const call = (service: string, service_data?: Record<string, unknown>) =>
      mutateAsync({ domain: "media_player", service, entity_id, service_data });

    switch (command.kind) {
      case "power":
        return void (await call(command.on ? "turn_on" : "turn_off"));
      case "playPause":
        return void (await call("media_play_pause"));
      case "next":
        return void (await call("media_next_track"));
      case "previous":
        return void (await call("media_previous_track"));
      case "seek":
        return void (await call("media_seek", { seek_position: command.position }));
      case "setVolume":
        return void (await call("volume_set", { volume_level: command.volume }));
      case "setMuted":
        return void (await call("volume_mute", { is_volume_muted: command.muted }));
      case "playMedia":
        return void (await call("play_media", {
          media_content_id: command.contentId,
          media_content_type: command.contentType,
        }));
      case "selectSource":
        return void (await call("select_source", { source: command.source }));
      case "shuffle":
        return void (await call("shuffle_set", { shuffle: command.on }));
      case "repeat":
        return void (await call("repeat_set", { repeat: command.mode }));
      default:
        throw new Error("unsupported command");
    }
  };

  return { run, isPending: isPending || native.isPending };
}
