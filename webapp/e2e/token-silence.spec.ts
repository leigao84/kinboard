import { test, expect } from "@playwright/test";
import { TOKEN_STEADY_MS, steadySinceAfterUse, tokenQuietDays } from "../src/lib/token-silence";
import { touchToken, type StoredToken } from "../src/lib/integration-store";

/**
 * A token that was in regular use and has gone quiet (#904). A household's own
 * Home Assistant was cut off for three weeks, and Settings showed a date.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-29T12:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

/** `last_used_at` and `steady_since` after these uses, in order. */
function used(times: number[]) {
  let token: { last_used_at: string | null; steady_since: string | null } = { last_used_at: null, steady_since: null };
  for (const at of times) token = { steady_since: steadySinceAfterUse(token, new Date(at)), last_used_at: iso(at) };
  return token;
}
const every = (step: number, from: number, to: number) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

test("used every hour for a week, then silent for three weeks: pointed out, with how long", () => {
  const token = used(every(HOUR, NOW - 28 * DAY, NOW - 21 * DAY));
  expect(tokenQuietDays(token, NOW)).toBe(21);
  // While it was in use, and on the evening it stopped, nothing.
  expect(tokenQuietDays(token, NOW - 21 * DAY + HOUR)).toBe(0);
  expect(tokenQuietDays(token, NOW - 21 * DAY + 24 * HOUR)).toBe(0);
  expect(tokenQuietDays(token, NOW - 21 * DAY + 26 * HOUR)).toBe(1);
});

test("a script that runs once a day is steady, and not silent between two runs", () => {
  const token = used(every(DAY, NOW - 10 * DAY, NOW - DAY));
  expect(tokenQuietDays(token, NOW)).toBe(0);
  expect(tokenQuietDays(token, NOW + 2 * HOUR)).toBe(1);
});

test("now and then, or only for a day, is not regular use", () => {
  expect(tokenQuietDays(used(every(3 * DAY, NOW - 30 * DAY, NOW - 5 * DAY)), NOW)).toBe(0);
  expect(tokenQuietDays(used(every(HOUR, NOW - 9 * DAY, NOW - 8 * DAY)), NOW)).toBe(0);
  expect(tokenQuietDays({ last_used_at: null, steady_since: null }, NOW)).toBe(0);
  // From before the column existed: not known, nothing claimed.
  expect(tokenQuietDays({ last_used_at: iso(NOW - 9 * DAY) }, NOW)).toBe(0);
});

test("a revoked token and an assistant are left alone", () => {
  const token = used(every(HOUR, NOW - 10 * DAY, NOW - 5 * DAY));
  expect(tokenQuietDays(token, NOW)).toBe(5);
  expect(tokenQuietDays({ ...token, revoked_at: iso(NOW) }, NOW)).toBe(0);
  expect(tokenQuietDays({ ...token, oauth_client_id: "assistant" }, NOW)).toBe(0);
});

test("a token that is back starts over", () => {
  const token = used([...every(HOUR, NOW - 20 * DAY, NOW - 10 * DAY), NOW - 2 * DAY]);
  expect(token.steady_since).toBe(iso(NOW - 2 * DAY));
  expect(tokenQuietDays(token, NOW)).toBe(0);
});

test("a use writes both times, at most once an hour", async () => {
  const realFetch = globalThis.fetch;
  const env = { url: process.env.POSTGREST_URL, key: process.env.TIEDENWERK_SERVICE_ROLE_KEY };
  process.env.POSTGREST_URL = "http://token-silence.invalid";
  process.env.TIEDENWERK_SERVICE_ROLE_KEY ??= "token-silence-key";
  const writes: unknown[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    writes.push(JSON.parse(String(init?.body)));
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  try {
    const steady = iso(NOW - TOKEN_STEADY_MS);
    const token = { id: "t", last_used_at: iso(NOW - 30 * 60_000), steady_since: steady } as StoredToken;
    await touchToken(token, new Date(NOW));
    expect(writes).toEqual([]);
    await touchToken({ ...token, last_used_at: iso(NOW - 2 * HOUR) }, new Date(NOW));
    await touchToken({ ...token, last_used_at: iso(NOW - 3 * DAY) }, new Date(NOW));
    expect(writes).toEqual([
      { last_used_at: iso(NOW), steady_since: steady },
      { last_used_at: iso(NOW), steady_since: iso(NOW) },
    ]);
  } finally {
    globalThis.fetch = realFetch;
    for (const [k, v] of [["POSTGREST_URL", env.url], ["TIEDENWERK_SERVICE_ROLE_KEY", env.key]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
