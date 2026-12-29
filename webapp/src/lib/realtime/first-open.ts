import type { QueryClient } from "@tanstack/react-query";

/**
 * What a screen reads again when its first live stream opens.
 *
 * Its first reads and the stream start at the same time, so a change that
 * lands between them is announced to nobody. Reading everything a second time
 * closes that gap, and doubles every page load. The server says when each of
 * the family's tables last changed (`recent`, lib/realtime/hub.ts), so only
 * those that changed since the page began to read are read again. When the
 * server cannot look back that far, everything is, as before.
 */

/** Requests on their way and rounding, on both sides: better one read too many. */
const MARGIN_MS = 5_000;
/** How long to wait for `recent`: a server that is not listening itself, or is older, does not send it. */
export const RECENT_WAIT_MS = 2_000;

/** How long ago the oldest data of this family on this page may have been read. */
export function readingForMs(client: QueryClient, familyId: string, now = Date.now()): number {
  // The page's age by both clocks: a device without a battery clock sets its
  // time during start-up, and performance.now() stops while it sleeps.
  let age = Math.max(performance.now(), now - performance.timeOrigin);
  for (const query of client.getQueryCache().getAll()) {
    if (query.state.dataUpdatedAt > 0 && query.queryKey.includes(familyId)) age = Math.max(age, now - query.state.dataUpdatedAt);
  }
  return age + MARGIN_MS;
}

/** The tables to read again, or null for everything. */
export function changedWhileReading(recent: unknown, readingMs: number): string[] | null {
  const { coversMs, tables } = (recent ?? {}) as { coversMs?: unknown; tables?: unknown };
  if (typeof coversMs !== "number" || coversMs < readingMs || !tables || typeof tables !== "object") return null;
  return Object.entries(tables)
    .filter(([, ageMs]) => !(typeof ageMs === "number" && ageMs > readingMs))
    .map(([table]) => table);
}
