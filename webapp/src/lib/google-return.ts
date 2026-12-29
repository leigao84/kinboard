import { FROM_DONE } from "@/lib/first-run";

/**
 * Where a Google connection started, carried through Google in the OAuth
 * `state` so that the callback can lead back there. A word from a fixed list,
 * never an address: `state` comes back in a URL anyone could have written.
 */
const RETURN_PATHS = {
  setup: "/setup/calendar",
  // The calendar step opened from the setup's last page, which it leads back to.
  "setup-done": `/setup/calendar?${FROM_DONE}`,
} as const;
export type GoogleReturn = keyof typeof RETURN_PATHS;

/** The start named in a request or a state; null (Settings) for anything else. */
export function parseGoogleReturn(value: unknown): GoogleReturn | null {
  return typeof value === "string" && Object.hasOwn(RETURN_PATHS, value) ? (value as GoogleReturn) : null;
}

/** The page to lead back to, with how it went. */
export function googleReturnPath(from: GoogleReturn | null, answer: "success" | "error", value: string): string {
  const path = from ? RETURN_PATHS[from] : "/settings/google";
  return `${path}${path.includes("?") ? "&" : "?"}${answer}=${encodeURIComponent(value)}`;
}

/**
 * Holds the random value of the connection this browser started. The start
 * (/api/google/auth) sets it and puts the same value into the state; the
 * callback goes on only when the two match, so an answer from Google counts
 * only in the browser that asked for it.
 */
export const GOOGLE_STATE_COOKIE = "kb_google_state";
/** Long enough to sign in to Google and read its screens. */
export const GOOGLE_STATE_TTL_S = 30 * 60;

export function encodeGoogleState(nonce: string, from: GoogleReturn | null): string {
  return Buffer.from(JSON.stringify({ nonce, ...(from ? { from } : {}) })).toString("base64");
}

/** The random value and the start in a returned state; null when it is not one of ours. */
export function decodeGoogleState(state: string | null): { nonce: string; from: GoogleReturn | null } | null {
  if (!state) return null;
  try {
    const data = JSON.parse(Buffer.from(state, "base64").toString()) as { nonce?: unknown; from?: unknown } | null;
    if (typeof data?.nonce !== "string" || !data.nonce) return null;
    return { nonce: data.nonce, from: parseGoogleReturn(data.from) };
  } catch {
    return null;
  }
}
