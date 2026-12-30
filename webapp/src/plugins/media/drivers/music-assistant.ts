import { z } from "zod";
import type { Capability, MediaPlayerState, RepeatMode } from "../types";

export const maConfig = z.strictObject({
  server_id: z.string().min(1).max(255),
  player_id: z.string().min(1).max(255),
  room_id: z.uuid().optional(),
  mcp: z.boolean().optional(),
});
const names = z.array(z.string()).default([]);
const optional = z.string().nullish();
const seconds = z.number().min(0).max(8640000000000).nullish();
export const maPlayer = z.object({
  player_id: z.string(),
  name: z.string(),
  type: optional,
  available: z.boolean(),
  enabled: z.boolean().default(true),
  playback_state: optional,
  state: optional,
  powered: z.boolean().nullish(),
  supported_features: names,
  can_group_with: names,
  group_members: names,
  static_group_members: names,
  synced_to: optional,
  active_group: optional,
  active_source: optional,
  volume_level: z.number().nullish(),
  volume_muted: z.boolean().nullish(),
  volume_control: optional,
  mute_control: optional,
  power_control: optional,
  elapsed_time: z.number().nullish(),
  elapsed_time_last_updated: seconds,
  current_media: z
    .object({
      uri: optional,
      media_type: optional,
      title: optional,
      artist: optional,
      album: optional,
      image_url: optional,
      duration: z.number().nullish(),
      elapsed_time: z.number().nullish(),
      elapsed_time_last_updated: seconds,
    })
    .nullish(),
  source_list: z
    .array(
      z.object({
        id: z.string(),
        can_play_pause: z.boolean().optional(),
        can_seek: z.boolean().optional(),
        can_next_previous: z.boolean().optional(),
      }),
    )
    .default([]),
});
export type Speaker = z.infer<typeof maPlayer>;
/** What concerns the speaker and the music it plays, not who else plays along. */
const ALONE: Capability[] = ["volume", "mute", "transport", "stop", "next", "previous", "seek", "ungroup"];
export function stateFromMa(
  p: Speaker,
  targets: MediaPlayerState["targets"] = [],
  artworkUrl?: string,
  queueAvailable = true,
  /** Its group reaches a player that was not chosen here: only what the speaker itself needs. */
  partial = false,
  /** `order`: the queue's, if it can be changed. `station`: a radio is all the queue has, so there is nothing to skip to. */
  { order, station = false }: { order?: { shuffle: boolean; repeat: RepeatMode }; station?: boolean } = {},
): MediaPlayerState {
  if (!p.enabled || !p.available) return { status: "unavailable", capabilities: [] };
  const playback = p.playback_state ?? p.state;
  const status =
    p.powered === false ? "off" : playback === "playing" || playback === "paused" ? playback : "idle";
  const active = status === "playing" || status === "paused";
  // Switched off, the server still names the last song.
  const media = status === "off" ? undefined : p.current_media;
  // The player counts from the start of its stream, the media from the start of the song.
  const [position, updated] =
    media?.elapsed_time != null
      ? [media.elapsed_time, media.elapsed_time_last_updated]
      : [p.elapsed_time, p.elapsed_time_last_updated];
  const has = (feature: string) => p.supported_features.includes(feature);
  const controlled = (control?: string | null) => !!control && control !== "none";
  const caps: Capability[] = [];
  const source = p.source_list.find((s) => s.id === p.active_source);
  const own = !p.active_source || p.active_source === p.player_id;
  if (has("power") || controlled(p.power_control)) caps.push("power");
  if (has("volume_set") || controlled(p.volume_control)) caps.push("volume");
  if (has("volume_mute") || controlled(p.mute_control)) caps.push("mute");
  if (p.synced_to || p.active_group) {
    caps.push("ungroup");
    // Its leader has no card here, so the music could be stopped nowhere.
    if (partial && active) caps.push("transport", "stop");
  } else {
    if (queueAvailable) caps.push("browse", "favorites", "search", "queue");
    if (targets.some((t) => t.group)) caps.push("group");
    if (queueAvailable && own && targets.some((t) => t.transfer)) caps.push("transfer");
    if (own && queueAvailable && order && !station) caps.push("shuffle", "repeat");
    if (status !== "off") {
      if ((own && queueAvailable) || source?.can_play_pause || has("pause")) caps.push("transport");
      if (status !== "idle") caps.push("stop");
      if (!(own && station) && ((own && queueAvailable && media) || source?.can_next_previous || has("next_previous")))
        caps.push("next", "previous");
      if (active && media?.duration && (source?.can_seek || has("seek"))) caps.push("seek");
    }
  }
  const capabilities = partial ? caps.filter((c) => ALONE.includes(c)) : caps;
  return {
    status,
    capabilities,
    ...(capabilities.includes("shuffle") ? order : {}),
    ...(partial ? { partialGroup: true } : {}),
    targets,
    title: media?.title ?? undefined,
    artist: media?.artist ?? undefined,
    album: media?.album ?? undefined,
    artworkUrl: media ? artworkUrl : undefined,
    volume: p.volume_level == null ? undefined : p.volume_level / 100,
    muted: p.volume_muted ?? undefined,
    duration: (active && media?.duration) || undefined,
    position: active ? (position ?? undefined) : undefined,
    positionUpdatedAt: active && updated ? new Date(updated * 1000).toISOString() : undefined,
  };
}
