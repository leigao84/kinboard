/**
 * The database half of Integration API authentication.
 *
 * Kept apart from lib/integration-auth.ts on purpose: that file holds the
 * *rules* — what a valid token is, which scope grants what — and is pure, so
 * it can be tested exhaustively without a database. This file is the part that
 * talks to Postgres, and is thin enough that reading it is the test.
 *
 * Nothing here ever takes a plaintext token. Callers hash first; a plaintext
 * credential must not be able to reach a query, a log line or an error message.
 */

import { createAdminClient } from "@/lib/db/server";
import { shouldRefreshLastUsed } from "@/lib/integration-auth";
import { steadySinceAfterUse } from "@/lib/token-silence";

export interface StoredToken {
  id: string;
  family_id: string;
  name: string;
  scopes: string[] | null;
  token_hash: string;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  /** In use without a longer break since then (lib/token-silence.ts). */
  steady_since?: string | null;
  oauth_client_id: string | null;
  resource: string | null;
}

/**
 * Look a token up by hash.
 *
 * Uses the service-role client because integration_tokens is REVOKEd from anon
 * and authenticated — the browser cannot read it at all, which is the point.
 *
 * Returns null for "no such token" rather than throwing. Whether a token is
 * unknown, revoked or expired is decided by `evaluateToken`, and all three
 * answer the caller identically.
 */
/**
 * Thrown when the token cannot be *checked*, as distinct from being wrong.
 *
 * These are not the same answer and must never be given the same one. "No such
 * token" is a permanent verdict a client should act on; "the database did not
 * respond" is a temporary condition it should retry through.
 */
export class TokenLookupUnavailable extends Error {
  constructor(cause?: unknown) {
    super("Could not verify the token");
    this.name = "TokenLookupUnavailable";
    this.cause = cause;
  }
}

export async function findTokenByHash(hash: string): Promise<StoredToken | null> {
  const db = createAdminClient();

  const { data, error } = await db
    .from("integration_tokens")
    .select("id, family_id, name, scopes, token_hash, expires_at, revoked_at, last_used_at, steady_since, oauth_client_id, resource")
    .eq("token_hash", hash)
    .maybeSingle();

  // `if (error || !data) return null` collapsed these two, and the collapse had
  // teeth: during a Tiedenwerk restart the lookup errors for a few seconds, the
  // caller was told 401, and Home Assistant — correctly believing a 401 — put
  // the integration into "reauthentication required" and STOPPED POLLING until
  // a human intervened. A database hiccup permanently disabled the
  // integration, and nothing in the logs said why.
  if (error) throw new TokenLookupUnavailable(error);
  if (!data) return null;
  return data as StoredToken;
}

/**
 * Record that a token was used — at most hourly.
 *
 * A heartbeat, not an access log. Writing on every request would put a row
 * update in front of every Integration API call, which on a wall display
 * polling every 60 seconds is a write per minute per token, forever, for
 * information nobody reads at that resolution.
 *
 * Deliberately fire-and-forget: a failure here must never fail the request the
 * caller actually made. The worst case is a stale timestamp in Settings.
 */
export async function touchToken(token: StoredToken, now: Date = new Date()): Promise<void> {
  if (!shouldRefreshLastUsed(token.last_used_at, now)) return;

  try {
    const db = createAdminClient();

    await db
      .from("integration_tokens")
      .update({ last_used_at: now.toISOString(), steady_since: steadySinceAfterUse(token, now) })
      .eq("id", token.id);
  } catch {
    // Intentionally swallowed — see above.
  }
}

/**
 * Read domain events after a cursor.
 *
 * Ordered by id, which is BIGSERIAL: that is what makes "everything after N"
 * a meaningful question. `limit` is capped by the caller. Throws when the
 * log cannot be read.
 */
export interface StoredEvent {
  id: number;
  event_type: string;
  payload_version: number;
  payload: Record<string, unknown>;
  actor_id: string | null;
  source: string;
  occurred_at: string;
}

export async function readEventsAfter(
  familyId: string,
  afterId: number | null,
  limit: number,
): Promise<StoredEvent[]> {
  const db = createAdminClient();

  let query = db
    .from("domain_events")
    .select("id, event_type, payload_version, payload, actor_id, source, occurred_at")
    .eq("family_id", familyId)
    .order("id", { ascending: true })
    .limit(limit);

  if (afterId !== null) query = query.gt("id", afterId);

  const { data, error } = await query;
  // An empty page means nothing happened. "Could not look" must not read the same.
  if (error) throw error;
  return (data ?? []) as StoredEvent[];
}

/**
 * The highest event id for a family, or 0 if there are none.
 *
 * A consumer connecting for the first time needs somewhere to start. Handing
 * it the current head — rather than 0 — means it does not replay the entire
 * retained history on first connect, which for a household that has been
 * running for a month is thousands of events describing things that already
 * happened. Throws when it cannot be read, rather than answering the 0 that
 * would ask for exactly that.
 */
export async function currentEventCursor(familyId: string): Promise<number> {
  const db = createAdminClient();

  const { data, error } = await db
    .from("domain_events")
    .select("id")
    .eq("family_id", familyId)
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data ? Number(data.id) || 0 : 0;
}

/** How long an event waits before it is handed out. */
export const EVENT_SETTLE_MS = 5_000;
/** An event dated further ahead than this is a clock that was wrong, not a new event. */
const EVENT_CLOCK_SLACK_MS = 60_000;

/**
 * The leading events of a page that are safe to hand out.
 *
 * An id is taken when the event is written, not when its transaction commits,
 * so 101 can be readable while 100 is still on its way. A consumer given 101
 * asks for "after 101" next, and 100 is never delivered. So the page stops at
 * the first event younger than a few seconds, which is longer than any write
 * here takes, and the next poll starts there.
 */
export function settledEvents<T extends Pick<StoredEvent, "occurred_at">>(events: readonly T[], now: Date): T[] {
  const fresh = events.findIndex((e) => {
    const age = now.getTime() - Date.parse(e.occurred_at);
    return age < EVENT_SETTLE_MS && age > -EVENT_CLOCK_SLACK_MS;
  });
  return fresh === -1 ? [...events] : events.slice(0, fresh);
}

/** More than are written within the few seconds an event is held. */
const NEWEST_EVENTS = 50;

/**
 * Where a family's log ends: `newest`, the highest id there is, and `settled`,
 * the id a consumer can go on from without missing one still held back. Both
 * 0 when there are no events. Throws when it cannot be read: "behind the
 * cursor" and "could not look" must not be the same answer to a caller about
 * to move that cursor back.
 */
export async function eventLogEnd(familyId: string, now: Date): Promise<{ newest: number; settled: number }> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("domain_events")
    .select("id, occurred_at")
    .eq("family_id", familyId)
    .order("id", { ascending: false })
    .limit(NEWEST_EVENTS);
  if (error) throw error;
  const rows = ((data ?? []) as { id: number | string; occurred_at: string }[])
    .map((row) => ({ id: Number(row.id), occurred_at: row.occurred_at }))
    .reverse();
  if (rows.length === 0) return { newest: 0, settled: 0 };
  // All of them held back: start before the first.
  const settled = settledEvents(rows, now).at(-1)?.id ?? rows[0].id - 1;
  return { newest: rows[rows.length - 1].id, settled };
}
