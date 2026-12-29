import type { CameraConfig } from "@/types/home-assistant";
import { SCHEME } from "@/lib/redact-url";

/**
 * The login out of a camera's address, into the fields that are kept secret.
 *
 * `rtsp://user:pass@camera/live` works, but the address is ordinary family
 * content: every screen reads it and it is in the family backup. The password
 * fields are not (lib/integration-secrets.ts). So wherever a camera setting is
 * saved, read or exported, a password in an address moves out of it, and
 * lib/go2rtc.ts puts it back on the server when the camera is asked.
 *
 * The addresses of a camera can be different devices, and a login only ever
 * goes where it was typed for. It moves into the Authentication fields
 * (`auth`), which every address signs in with, when that changes nothing for
 * the others' hosts; otherwise the address keeps it beside them, in
 * `stream_auth`, `small_stream_auth` or `snapshot_auth`. The small stream
 * (lib/camera-small-stream.ts) follows the large one's own login while both
 * are on the same machine. An address's own login goes before the
 * fields, as one written into it did. A stored password stays with the host it
 * was typed for: one of an address goes when that address names another
 * machine, and the one in the fields has to be typed again.
 *
 * A user name without a password stays where it is.
 */

type Login = { username: string; password: string };
type Camera = Record<string, unknown>;
const ADDRESSES = ["stream", "small_stream", "snapshot"] as const;
type Address = (typeof ADDRESSES)[number];

/** Source prefixes (`ffmpeg:`), scheme, authority, and the rest from its first `/`, `?` or `#`. */
const ADDRESS = new RegExp(String.raw`^(\s*(?:${SCHEME}:)*?${SCHEME}:\/\/)([^/?#]*)([\s\S]*)$`, "i");
/** `?src=rtsp://…`: a second address in the query, before any `@`. */
const NESTED = new RegExp(String.raw`^[^?#@]*\?[^@]*?=(?:${SCHEME}:)*?${SCHEME}:\/\/`, "i");
/** A backslash or a control character: `fetch`, go2rtc and this file end the host of such an address in different places. */
const UNCLEAR = /[\\\u0000-\u001f\u007f]/;
/** `http:/cam`, `http:cam`: `fetch` reads a host there, ADDRESS does not. */
const NO_HOST = new RegExp(String.raw`^\s*(?:${SCHEME}:)*?(?:https?|rtsps?):(?!\/\/[^/])`, "i");
const CERTAIN_HOST = /^(?:\d{1,3}(?:\.\d{1,3}){3}|localhost)$/i;
const DEFAULT_PORT: Record<string, string> = { rtsp: "554", rtsps: "322", http: "80", https: "443" };

/** `%41` → `A`, anything that is no valid escape as typed. */
function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    // One stray `%` must not lose the escapes beside it, nor the password.
    return value.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    });
  }
}

/**
 * An address read into its parts, and how sure that is.
 *
 * The login ends at the last `@` before the path. A `/`, `?` or `#` typed
 * into a password as is ends the authority early, though: what is left of it
 * is `user:start-of-password`. With a port that is no number that is certain,
 * and the login ends at the last `@` there is. With a number,
 * `rtsp://name:12/34@host` is just as well a path with an `@` in it, on a
 * host called `name`: such an address is `ambiguous`.
 */
function read(address: unknown): { head: string; userinfo: string | null; tail: string; ambiguous: boolean } | null {
  const m = typeof address === "string" ? ADDRESS.exec(address) : null;
  if (!m) return null;
  const [, head, authority, rest] = m;
  const at = authority.lastIndexOf("@");
  const userinfo = at < 0 ? null : authority.slice(0, at);
  const plain = { head, userinfo, tail: authority.slice(at + 1) + rest, ambiguous: false };
  if (!rest.includes("@")) return plain;
  const port = /^([^[\]:]*):(.*)$/.exec(authority.slice(at + 1));
  const portIsNumber = !port || /^\d*$/.test(port[2]);
  // A second address in the query (`?src=rtsp://…@…`) says nothing about this one.
  if (portIsNumber && NESTED.test(rest)) return plain;
  // `rtsp://u:p@cam/a@b`: a path with an `@`, or a password with an `@` and a `/`.
  if (userinfo?.includes(":")) return { ...plain, ambiguous: !CERTAIN_HOST.test(plain.tail.split(/[:/?#]/)[0]) };
  if (!port) return plain;
  if (portIsNumber) return { ...plain, ambiguous: !CERTAIN_HOST.test(port[1]) };
  const end = rest.lastIndexOf("@");
  return { head, userinfo: authority + rest.slice(0, end), tail: rest.slice(end + 1), ambiguous: rest.indexOf("@") !== end };
}

/** Whether it cannot be told where the login in an address ends. */
export function ambiguousAddress(address: unknown): boolean {
  return read(address)?.ambiguous ?? false;
}

/** What an option may be set to: a name or a number, so nothing ffmpeg takes for an argument, a file or an address. */
const PLAIN_VALUE = /^(?:-?\d+|\w[\w/.,-]*)?$/;
/** A camera's own WebSocket, `ws://cam:80/path`, in the form every parser reads alike. */
const WEBSOCKET = /^wss?:\/\/([a-z0-9.-]+)(?::\d+)?(?:\/[^\\@\s]*)?$/i;

/** The options behind an address, `#name=value`, as go2rtc reads them. */
function options(address: unknown): { name: string; value: string }[] {
  return (read(address)?.tail ?? "").split("#").slice(1).flatMap((option) => {
    const eq = option.indexOf("=");
    return eq > 0 ? [{ name: option.slice(0, eq), value: option.slice(eq + 1) }] : [];
  });
}

/**
 * Whether an option can send the login to a host the address does not name.
 *
 * `transport` other than tcp and udp is an address of its own that go2rtc
 * connects to instead. Behind `ffmpeg:` the options become arguments of its
 * command line, where the login stands too: a free one can name another
 * host, or a file such as that command line. Other sources keep them to themselves.
 */
function redirectingOption(address: unknown): boolean {
  const toFfmpeg = /(?:^|:)\s*ffmpeg:/i.test(read(address)?.head ?? "");
  return options(address).some(({ name, value }) => {
    if (name !== "transport") return toFfmpeg && !PLAIN_VALUE.test(value);
    const socket = WEBSOCKET.exec(value)?.[1].toLowerCase();
    return !/^(?:tcp|udp)?$/.test(value) && (socket === undefined || socket !== named(address)?.host);
  });
}

const addressUnreadable = (address: unknown) => typeof address === "string" && (UNCLEAR.test(address) || NO_HOST.test(address));

export type AddressProblem = "unreadable" | "ambiguous" | "option";

/** Why an address is not saved: its host cannot be read for certain, or where its login ends, or an option names another host. */
export function addressProblem(address: unknown): AddressProblem | null {
  if (addressUnreadable(address)) return "unreadable";
  if (ambiguousAddress(address)) return "ambiguous";
  return redirectingOption(address) ? "option" : null;
}

/** An address and the login typed into it; null when there is no password in it. */
export function loginInAddress(address: unknown): { address: string; login: Login } | null {
  const parts = read(address);
  const colon = parts?.userinfo?.indexOf(":") ?? -1;
  if (!parts?.userinfo || colon < 0 || colon === parts.userinfo.length - 1) return null;
  return {
    address: parts.head + parts.tail,
    login: { username: decode(parts.userinfo.slice(0, colon)), password: decode(parts.userinfo.slice(colon + 1)) },
  };
}

/** Sources that connect to the host in their address. Others may ask a service of their own (`ivideon://`). */
const OPENS_ITS_HOST = /^(?:ffmpeg:)?(?:rtsps?|https?):\/\/$/;

/** Head, host and port of an address as go2rtc or `fetch` reads them. Null when that is not certain. */
function named(address: unknown): { head: string; host: string; port: string } | null {
  if (addressUnreadable(address)) return null;
  const parts = read(address);
  if (!parts) return null;
  const head = parts.head.trim().toLowerCase();
  const scheme = head.split(":").at(-2) ?? "";
  let host: string;
  let port: string;
  if (scheme === "http" || scheme === "https") {
    // The parser `fetch` uses: it also reads `0x0a000005` and `%63am`.
    try {
      ({ hostname: host, port } = new URL(`${scheme}://${parts.tail}`));
    } catch {
      return null;
    }
  } else {
    const m = /^(\[[^\]]*\]|[^:/?#]*)(?::(\d*))?(?=[/?#]|$)/.exec(parts.tail);
    if (!m) return null;
    // Lower case turns a few other letters into ASCII ones, a Kelvin sign into a k.
    if (/[^\u0000-\u007f]/.test(m[1])) return null;
    host = m[1].toLowerCase();
    port = m[2];
  }
  return host ? { head, host, port: port || DEFAULT_PORT[scheme] || "" } : null;
}

/** The machine an address names: its host, and with scheme, port and WebSocket. Null when that is not certain. */
function machine(address: unknown): { host: string; endpoint: string } | null {
  const at = redirectingOption(address) ? null : named(address);
  if (!at) return null;
  const sockets = options(address).filter((o) => o.name === "transport" && WEBSOCKET.test(o.value)).map((o) => `#${o.value}`);
  return {
    host: OPENS_ITS_HOST.test(at.head) ? at.host : at.head + at.host,
    endpoint: `${at.head}${at.host}:${at.port}${sockets.join("")}`,
  };
}

/** Whether two addresses name the same machine; one that cannot be read is only like itself. */
function sameMachine(a: unknown, b: unknown, by: "host" | "endpoint"): boolean {
  const known = machine(a)?.[by];
  return a === b || (known !== undefined && known === machine(b)?.[by]);
}

/** `/api/cameras/webrtc?src=door`: a stream of this server, no login is ever sent there. */
const ownPath = (address: unknown) => typeof address === "string" && /^\/(?!\/)/.test(address);

/** A small stream can be a go2rtc stream, by its bare name too: no host, and no login is ever sent there. */
const isStreamName = (address: unknown) => ownPath(address) || (typeof address === "string" && /^\s*[A-Za-z0-9_-]+\s*$/.test(address));

const isLogin = (v: unknown): v is Login =>
  typeof v === "object" && v !== null && Boolean((v as Login).username || (v as Login).password);
const same = (a: Login, b: Login) => a.username === b.username && a.password === b.password;

/** The camera with every password in its addresses moved; the same object when there is none. */
export function moveCameraLogin<T>(camera: T): T {
  if (typeof camera !== "object" || camera === null) return camera;
  const out = { ...camera } as Camera;
  let own = ADDRESSES.flatMap((name) => {
    const found = loginInAddress(out[`${name}_url`]);
    if (!found) return [];
    out[`${name}_url`] = found.address;
    return [{ name, login: found.login }];
  });
  if (own.length === 0) return camera;
  // A login without a user name gave way to the fields (withRtspCredentials).
  if (isLogin(out.auth)) own = own.filter((o) => o.login.username);

  let taken = false;
  for (const { name, login } of own) {
    const others = ADDRESSES.filter((other) => other !== name && out[`${other}_url`] && !(other === "small_stream" && isStreamName(out.small_stream_url)));
    const sameHost = others.every((other) => sameMachine(out[`${other}_url`], out[`${name}_url`], "host"));
    const otherUsesFields = others.some(
      (other) =>
        !own.some((o) => o.name === other) && !isLogin(out[`${other}_auth`]) &&
        // The small stream comes along with the large one's login.
        !(name === "stream" && other === "small_stream" && sameMachine(out.small_stream_url, out.stream_url, "endpoint")),
    );
    const fields = isLogin(out.auth) ? out.auth : null;
    if (fields && same(fields, login)) {
      delete out[`${name}_auth`];
    } else if (!taken && sameHost && !(fields && otherUsesFields)) {
      // Digest answers a camera that asks, and sends nothing to one that does not.
      out.auth = { type: "digest", ...(out.auth as object | undefined), ...login };
      delete out[`${name}_auth`];
      taken = true;
    } else {
      out[`${name}_auth`] = login;
    }
  }
  return out as T;
}

const camerasOf = (value: unknown): unknown[] | null => {
  const cameras = (value as { cameras?: unknown } | null | undefined)?.cameras;
  return Array.isArray(cameras) ? cameras : null;
};

/** `value` with each camera changed by `change`; the same value when none is. */
function mapCameras<T>(value: T, change: (camera: unknown) => unknown): T {
  const cameras = camerasOf(value);
  if (!cameras) return value;
  const changed = cameras.map(change);
  return changed.some((c, i) => c !== cameras[i]) ? { ...value, cameras: changed } : value;
}

/** `moveCameraLogin` for a whole `cameras` setting. */
export function moveCameraLogins<T>(value: T): T {
  return mapCameras(value, moveCameraLogin);
}

const cameraIn = (value: unknown, id: unknown) =>
  camerasOf(value)?.find((c) => typeof id === "string" && (c as Camera | null)?.id === id) as Camera | undefined;

/**
 * A save sends an address's own login back masked. When the address now names
 * another machine (scheme, host or port), the stored login is not for it and
 * goes: only one typed with the new address counts.
 */
export function forgetMovedLogins<T>(value: T, previous: unknown, masked: string): T {
  return mapCameras(value, (camera) => {
    const before = cameraIn(previous, (camera as Camera | null)?.id);
    if (!before) return camera;
    const out = { ...(camera as Camera) };
    let changed = false;
    for (const name of ADDRESSES) {
      if ((out[`${name}_auth`] as Login | undefined)?.password !== masked) continue;
      if (sameMachine(out[`${name}_url`], before[`${name}_url`], "endpoint")) continue;
      delete out[`${name}_auth`];
      changed = true;
    }
    return changed ? out : camera;
  });
}

/** What an address signs in with: its own login, else, for the small stream, the large one's on the same machine, else the fields. */
function loginOf(camera: Camera, name: Address): unknown {
  const followsStream = name === "small_stream" && sameMachine(camera.small_stream_url, camera.stream_url, "endpoint");
  return camera[`${name}_auth`] ?? (followsStream ? camera.stream_auth : undefined) ?? camera.auth;
}

/** The addresses of a camera that sign in with the fields, `auth`. */
const signInWithFields = (camera: Camera) =>
  ADDRESSES.filter((name) => camera[`${name}_url`] && loginOf(camera, name) === camera.auth)
    .map((name) => camera[`${name}_url`])
    .filter((url) => !(url === camera.small_stream_url && isStreamName(url)));

/**
 * The name of the first camera whose password has to be typed again, else
 * null. A save sends the password of the fields back masked. When an address
 * that signs in with them names a host they were not used for before (it was
 * changed or added, or lost a login of its own), that password was not
 * entered for it, so the save is refused rather than the login sent there or
 * dropped unsaid.
 */
export function passwordNeededAgain(value: unknown, previous: unknown, masked: string): string | null {
  for (const camera of camerasOf(moveCameraLogins(forgetMovedLogins(value, previous, masked))) ?? []) {
    const now = camera as Camera | null;
    const before = cameraIn(previous, now?.id);
    // No password stored: nothing to send anywhere.
    if (!now || !before || !isLogin(before.auth) || !before.auth.password) continue;
    if ((now.auth as Login | undefined)?.password !== masked) continue;
    const known = signInWithFields(before);
    const moved = signInWithFields(now).some((url) => !ownPath(url) && !known.some((k) => sameMachine(url, k, "host")));
    if (moved) return String(now.name ?? now.id ?? "?");
  }
  return null;
}

/** The first camera with an address changed to one that is not saved, and why, else null. */
export function newAddressProblem(value: unknown, previous: unknown): { camera: string; problem: AddressProblem } | null {
  for (const camera of (camerasOf(value) ?? []) as (Camera | null)[]) {
    const before = cameraIn(previous, camera?.id);
    for (const name of ADDRESSES) {
      const url = camera?.[`${name}_url`];
      const problem = url === before?.[`${name}_url`] ? null : addressProblem(url);
      if (problem) return { camera: String(camera?.name ?? camera?.id ?? "?"), problem };
    }
  }
  return null;
}

/** The login one of a camera's addresses signs in with. */
export function cameraLogin(camera: CameraConfig, address: Address): Login | undefined {
  return loginOf(camera as unknown as Camera, address) as Login | undefined;
}
