/**
 * The link behind the QR code for the next device: the join page with the
 * family code filled in. The code sits after the "#", which a browser keeps
 * to itself: it is in no request, so in no server or proxy log, and in no
 * Referer. The join page takes it out of the address bar as it reads it.
 */

const CODE = /^[A-Z0-9]{6}$/;

/** This computer only: another device that opens it reaches itself. */
const LOOPBACK = /^(?:localhost|.+\.localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[::1?\])$/i;

/** The link, or null where another device could not use it. */
export function joinLink(origin: string, code: string): string | null {
  if (!CODE.test(code)) return null;
  try {
    const url = new URL(origin);
    if (!/^https?:$/.test(url.protocol) || LOOPBACK.test(url.hostname)) return null;
    return `${url.origin}/join#code=${code}`;
  } catch {
    return null;
  }
}

/** The family code in the address's "#…" part, or null. */
export function codeFromHash(hash: string): string | null {
  const code = new URLSearchParams(hash.replace(/^#/, "")).get("code")?.toUpperCase() ?? "";
  return CODE.test(code) ? code : null;
}
