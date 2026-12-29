/**
 * The STUN servers a live camera view asks for this device's public address.
 *
 * None unless the household entered one for the camera: such a server is
 * outside the home and learns of every view. go2rtc names its own addresses in
 * its answer, so a view at home, or from outside with its port reachable,
 * needs none. go2rtc has a list of its own (`ice_servers` in its config), which
 * this does not touch.
 */
const STUN_ADDRESS = /^(?:stuns?:)?([a-z0-9.-]+|\[[0-9a-f:.]+\])(?::(\d{1,5}))?$/i;

/** `host`, `host:port` or a `stun:` address in the form a browser takes; null for anything else. */
export function normalizeStunServer(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const address = value.trim();
  const parts = STUN_ADDRESS.exec(address);
  if (!parts || Number(parts[2] ?? 3478) > 65535) return null;
  return /^stuns?:/i.test(address) ? address : `stun:${address}`;
}

/** An address the browser would throw on is left out: the view then works as without one. */
export function iceServersFor(stunServer: unknown): RTCIceServer[] {
  const urls = normalizeStunServer(stunServer);
  return urls ? [{ urls }] : [];
}
