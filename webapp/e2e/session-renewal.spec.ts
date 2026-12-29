import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { GET as tokenGet } from "../src/app/api/session/token/route";
import { SESSION_COOKIE } from "../src/lib/session";
import { STUB_FAMILY_ID, isStubDbUrl, withStubSession } from "./helpers/stub-session";

/**
 * A session in use does not run out (#914). It ended a year to the day after
 * joining, whatever the screen did since, and the screen then said it had been
 * removed from the family. /api/session/token, which every screen asks at
 * least hourly, gives it the full year back in time, cookie included; one that
 * did run out leaves the screen free to sign itself back in, while one that
 * was signed out stays signed out.
 */
withStubSession();

const DAY = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const realFetch = globalThis.fetch;
let row: Record<string, unknown>;
let writes: { url: URL; body: Record<string, unknown> }[];
/** What the renewal's own conditions still match. */
let renewed: boolean;

test.beforeEach(() => {
  process.env.JWT_SECRET ??= "a-secret-for-this-spec-only-0123456789";
  row = {
    id: "c1a0de00-5e55-4000-8000-00000000a001", family_id: STUB_FAMILY_ID, device_id: "c1a0de00-5e55-4000-8000-00000000d001",
    expires_at: inDays(364), revoked_at: null, last_used_at: new Date().toISOString(), settings_unlocked_until: null,
  };
  writes = [];
  renewed = true;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!isStubDbUrl(url)) throw new Error(`unexpected request to ${url}`);
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (init?.method === "PATCH") {
      writes.push({ url: new URL(url), body: JSON.parse(String(init.body)) });
      return json(renewed ? [{ id: row.id }] : []);
    }
    return json([row]);
  }) as typeof fetch;
});
test.afterEach(() => {
  globalThis.fetch = realFetch;
});

async function ask(cookieName: string = SESSION_COOKIE) {
  const res = await tokenGet(new NextRequest("http://localhost:3000/api/session/token", { headers: { cookie: `${cookieName}=the-token` } }));
  return { body: await res.json(), cookie: res.cookies.get(SESSION_COOKIE) };
}

test("a session with most of its year left is left alone", async () => {
  row.expires_at = inDays(300);
  const { body, cookie } = await ask();
  expect(body.session).toBe("ok");
  expect(writes).toEqual([]);
  expect(cookie).toBeUndefined();
});

test("one that has used up a third gets the full year again, and its cookie with it", async () => {
  for (const name of [SESSION_COOKIE, "kinboard_session"]) {
    writes = [];
    row.expires_at = inDays(200);
    const { body, cookie } = await ask(name);
    expect(body.session).toBe("ok");
    expect(writes).toHaveLength(1);
    expect(Math.round((Date.parse(String(writes[0].body.expires_at)) - Date.now()) / DAY)).toBe(365);
    // Never brings back a session that was signed out in the meantime.
    expect(writes[0].url.searchParams.get("revoked_at")).toBe("is.null");
    expect(writes[0].url.searchParams.get("id")).toBe(`eq.${row.id}`);
    expect(cookie).toMatchObject({ value: "the-token", maxAge: 365 * 24 * 60 * 60, httpOnly: true });
  }
});

test("signed out between the check and the renewal: no cookie", async () => {
  row.expires_at = inDays(10);
  renewed = false;
  const { cookie } = await ask();
  expect(writes).toHaveLength(1);
  expect(cookie).toBeUndefined();
});

test("a session that ran out is 'none': the screen signs itself back in", async () => {
  row.expires_at = inDays(-1);
  const { body, cookie } = await ask();
  expect(body).toMatchObject({ token: null, familyId: null, session: "none" });
  expect(writes).toEqual([]);
  expect(cookie).toBeUndefined();
});

test("a removed device stays removed, run out or not", async () => {
  for (const change of [{ revoked_at: inDays(-2) }, { device_id: null }]) {
    Object.assign(row, { revoked_at: null, device_id: "c1a0de00-5e55-4000-8000-00000000d001" }, change);
    for (const days of [200, -1]) {
      row.expires_at = inDays(days);
      expect((await ask()).body).toMatchObject({ token: null, session: "revoked" });
    }
  }
  expect(writes).toEqual([]);
});
