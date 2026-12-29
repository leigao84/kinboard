import { addressProblem } from "@/lib/camera-login";
import type { CameraConfig } from "@/types/home-assistant";

/**
 * A camera's second, smaller stream, for a connection that cannot carry the
 * large one. Optional: a camera without one is played as it always was.
 *
 * It is an address like the camera's own (`rtsp://…`), or the name of a stream
 * from go2rtc.yaml. A named camera may also carry it in its own address, as
 * `&away=<name>`, which was the only way to have one up to 1.54.
 *
 * The server picks the address (api/cameras/webrtc): the browser only asks for
 * the large or the small one.
 */

/** A go2rtc stream name. go2rtc reads anything else as a source to dial. */
export const STREAM_NAME = /^[A-Za-z0-9_-]+$/;

/** What go2rtc may be asked to open as a small stream: a camera's own address, nothing it would run or look up elsewhere. */
const DIALLED = /^(?:ffmpeg:)?(?:rtsps?|https?):\/\/[^/?#]/i;

/** The named stream an address of this server plays (`/api/cameras/webrtc?src=<name>`), and its `away`. */
function ownRoute(address: unknown): { src: string; away: string | null } | null {
  if (typeof address !== "string") return null;
  try {
    const url = new URL(address.trim(), "http://localhost");
    const src = url.searchParams.get("src");
    if (!url.pathname.replace(/\/+$/, "").endsWith("/api/cameras/webrtc") || !src || !STREAM_NAME.test(src)) return null;
    const away = url.searchParams.get("away");
    return { src, away: away && STREAM_NAME.test(away) ? away : null };
  } catch {
    return null;
  }
}

/** The stream name in a camera's address, or null when it is no named stream. */
export function namedStream(address: unknown): string | null {
  return ownRoute(address)?.src ?? null;
}

/** What a small stream's address means to go2rtc: a name or an address to dial. Null when it is neither. */
export function smallSource(address: unknown): { name: string } | { address: string } | null {
  if (typeof address !== "string") return null;
  const value = address.trim();
  if (STREAM_NAME.test(value)) return { name: value };
  const name = namedStream(value);
  if (name) return { name };
  return DIALLED.test(value) && addressProblem(value) === null ? { address: value } : null;
}

type Streams = Pick<CameraConfig, "stream_type" | "stream_url" | "small_stream_url">;

/** Whether this kind of camera can have a small stream: not MJPEG, and not one played by a server other than ours. */
export function takesSmallStream({ stream_type, stream_url }: Pick<Streams, "stream_type" | "stream_url">): boolean {
  return stream_type === "rtsp" || (stream_type === "webrtc" && namedStream(stream_url) !== null);
}

/** The camera's small stream as stored, or null when it has none (or none that can be played). */
export function smallStreamOf(camera: Streams): string | null {
  if (!takesSmallStream(camera)) return null;
  if (camera.small_stream_url) return smallSource(camera.small_stream_url) ? camera.small_stream_url : null;
  return camera.stream_type === "webrtc" ? (ownRoute(camera.stream_url)?.away ?? null) : null;
}

/** A named camera's address without its `&away=`, for a dialog that shows the small stream in a field of its own. */
export function withoutAway(address: string): string {
  if (!ownRoute(address)?.away) return address;
  const [path, ...query] = address.split("?");
  const kept = query.join("?").split("&").filter((part) => !part.startsWith("away="));
  return `${path}?${kept.join("&")}`;
}

/**
 * The two addresses as the dialog saves them. `&away=` moves to the small
 * stream's own field only with a change: a version before that field, gone
 * back to, knows the small stream only from the address.
 */
export function savedStreams(before: Streams | null, large: string, small: string): Pick<Streams, "stream_url" | "small_stream_url"> {
  if (before && large === withoutAway(before.stream_url) && small === (smallStreamOf(before) ?? "")) {
    return { stream_url: before.stream_url, small_stream_url: before.small_stream_url };
  }
  return { stream_url: large, small_stream_url: small || undefined };
}

export interface SmallStreamSuggestion {
  maker: "hikvision" | "dahua";
  address: string;
  /** Hikvision: the channel in the address, and the one of its small stream. */
  channel?: { large: string; small: string };
}

const HIKVISION = /\/Streaming\/Channels\/(\d{1,3})01(?=[/?#]|$)/i;
const DAHUA = /\/cam\/realmonitor\?(?:[^#]*&)?subtype=0(?=[&#]|$)/i;

/** Where the makers whose addresses follow a pattern usually have the small stream. Only ever offered, never filled in. */
export function suggestSmallStream(large: string): SmallStreamSuggestion | null {
  const address = large.trim();
  if (!DIALLED.test(address)) return null;
  const channel = HIKVISION.exec(address)?.[1];
  if (channel) {
    return {
      maker: "hikvision",
      address: address.replace(HIKVISION, (hit) => `${hit.slice(0, -2)}02`),
      channel: { large: `${channel}01`, small: `${channel}02` },
    };
  }
  if (DAHUA.test(address)) {
    return { maker: "dahua", address: address.replace(DAHUA, (hit) => `${hit.slice(0, -1)}1`) };
  }
  return null;
}

/**
 * The first camera whose small stream was changed to something go2rtc is not
 * asked to play, else null. Its login and options are checked like every other
 * address of a camera (lib/camera-login.ts).
 */
export function newSmallStreamProblem(value: unknown, previous: unknown): string | null {
  const camerasOf = (setting: unknown) => {
    const cameras = (setting as { cameras?: unknown } | null | undefined)?.cameras;
    return (Array.isArray(cameras) ? cameras : []) as (Partial<CameraConfig> | null)[];
  };
  for (const camera of camerasOf(value)) {
    const address: unknown = camera?.small_stream_url;
    if (address === undefined || address === null || address === "" || smallSource(address)) continue;
    if (camerasOf(previous).some((c) => c?.id === camera?.id && c?.small_stream_url === address)) continue;
    return String(camera?.name ?? camera?.id ?? "?");
  }
  return null;
}
