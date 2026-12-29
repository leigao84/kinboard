/**
 * An integration token that was in regular use and has gone quiet.
 *
 * Settings → Integration tokens points it out: a household's own Home
 * Assistant was cut off for three weeks, and nothing said so. "Regular" is a
 * use without a longer break for days on end (`steady_since`, written with
 * `last_used_at`, migration 162); a token used now and then never counts.
 *
 * Pure: the server writes with the first function, the page asks the second.
 */

/**
 * A break. A day and an hour, not a day: a script that runs once a day is
 * steady too, and `last_used_at` is up to an hour old by design
 * (LAST_USED_REFRESH_MS in lib/integration-auth.ts).
 */
export const TOKEN_BREAK_MS = 25 * 60 * 60 * 1000;
/** Steady for this long before its silence means anything. */
export const TOKEN_STEADY_MS = 3 * 24 * 60 * 60 * 1000;

/** `last_used_at` younger than this can belong to a token that is in use this very minute. */
export const TOKEN_RECENT_MS = 61 * 60 * 1000;

interface TokenUse {
  last_used_at: string | null;
  steady_since?: string | null;
}

/** What `steady_since` is after a use now: unchanged, or now after a break. */
export function steadySinceAfterUse(token: TokenUse, now: Date): string {
  const last = Date.parse(token.last_used_at ?? "");
  const steady = token.steady_since;
  const unbroken = now.getTime() - last <= TOKEN_BREAK_MS;
  return steady && unbroken ? steady : now.toISOString();
}

/** For how many days a token that was in regular use has been silent; 0 when there is nothing to point out. */
export function tokenQuietDays(
  token: TokenUse & { revoked_at?: string | null; oauth_client_id?: string | null },
  now: number,
): number {
  // An assistant is used when somebody talks to it: a day without is no sign.
  if (token.revoked_at || token.oauth_client_id) return 0;
  const last = Date.parse(token.last_used_at ?? "");
  const steady = Date.parse(token.steady_since ?? "");
  const quiet = last - steady >= TOKEN_STEADY_MS && now - last > TOKEN_BREAK_MS;
  return quiet ? Math.floor((now - last) / 86_400_000) : 0;
}
