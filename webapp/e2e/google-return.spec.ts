import { test, expect } from "@playwright/test";
import { google } from "../src/lib/google-apis";
import { NextRequest } from "next/server";
import { STUB_FAMILY_ID, stubSessionAnswer, stubSessionCookie, withStubSession } from "./helpers/stub-session";
import { GOOGLE_STATE_COOKIE } from "../src/lib/google-return";
import { GET as authRoute } from "../src/app/api/google/auth/route";
import { GET as callbackRoute } from "../src/app/api/google/callback/route";

/**
 * Connecting Google from the first-run wizard used to end in Settings →
 * Google Calendar, whatever had been started. The start now travels through
 * Google in the OAuth state, as a word from a fixed list, and the callback
 * leads back there. Both routes run in process; Google is a stub.
 */

withStubSession();
const ENV = { GOOGLE_CLIENT_ID: "stub-client", GOOGLE_CLIENT_SECRET: "stub-secret" };
const envBefore: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
// The Google client brings its own HTTP client, so it is stubbed at its methods.
const client = google.auth.OAuth2.prototype as unknown as Record<"getToken" | "request", unknown>;
const realClient = { getToken: client.getToken, request: client.request };
/** What the callback wrote to the settings table, newest last. */
let saved: { key?: string; value?: Record<string, unknown> }[] = [];
/** The family's stored google_calendar setting. */
let stored: Record<string, unknown> | null = null;
/** Whether the family has a settings PIN; this session has not entered it. */
let pinSet = false;

test.beforeAll(() => {
  for (const [k, v] of Object.entries(ENV)) {
    envBefore[k] = process.env[k];
    process.env[k] = v;
  }
});
test.afterAll(() => {
  for (const k of Object.keys(ENV)) {
    if (envBefore[k] === undefined) delete process.env[k];
    else process.env[k] = envBefore[k];
  }
});
test.beforeEach(() => {
  saved = [];
  stored = null;
  pinSet = false;
  connection = undefined;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.pathname.endsWith("/settings") && url.hostname.endsWith(".invalid")) {
      if (method === "GET") {
        const rows = stored && url.searchParams.get("key") === "eq.google_calendar" ? [{ value: stored }] : [];
        return Response.json(rows);
      }
      saved.push(JSON.parse(String(init?.body)));
    }
    if (url.pathname.endsWith("/integration_secrets") && method === "GET" && url.searchParams.get("key") === "eq.settings_pin") {
      return Response.json(pinSet ? [{ value: { pin: "4711" } }] : []);
    }
    const answer = stubSessionAnswer(input, init);
    if (answer) return answer;
    throw new Error(`unexpected request to ${url.hostname}`);
  }) as typeof fetch;
  client.getToken = async () => ({ tokens: { access_token: "at", refresh_token: "rt", token_type: "Bearer", scope: "calendar" } });
  client.request = async () => ({ data: { email: "someone@example.org" } });
});
test.afterEach(() => {
  globalThis.fetch = realFetch;
  Object.assign(client, realClient);
});

/** The browser's connection cookie: set by the start, sent to the callback. */
let connection: string | undefined;
const get = (path: string) =>
  new NextRequest(`http://localhost:3000${path}`, {
    headers: { cookie: [stubSessionCookie, connection && `${GOOGLE_STATE_COOKIE}=${connection}`].filter(Boolean).join("; ") },
  });

async function stateFor(from: string): Promise<string> {
  const res = await authRoute(get(`/api/google/auth?family_id=${STUB_FAMILY_ID}${from}`));
  connection = res.cookies.get(GOOGLE_STATE_COOKIE)?.value;
  const google = new URL(res.headers.get("location")!);
  expect(google.hostname).toBe("accounts.google.com");
  return google.searchParams.get("state")!;
}
async function backTo(query: Record<string, string>): Promise<string> {
  const res = await callbackRoute(get(`/api/google/callback?${new URLSearchParams(query)}`));
  const to = new URL(res.headers.get("location")!);
  expect(to.origin).toBe("http://localhost:3000");
  return to.pathname + to.search;
}
const savedGoogle = () => saved.filter((s) => s.key === "google_calendar").at(-1)?.value;

test("started in the wizard: back in the wizard, connected and keeping itself up to date", async () => {
  const state = await stateFor("&from=setup");
  expect(await backTo({ code: "c", state })).toBe("/setup/calendar?success=true");
  expect(savedGoogle()).toMatchObject({ auto_sync: true, email: "someone@example.org" });
});

test("cancelled at Google: back in the wizard too", async () => {
  const state = await stateFor("&from=setup");
  expect(await backTo({ error: "access_denied", state })).toBe("/setup/calendar?error=access_denied");
});

test("started on the step opened from the setup's last page: back on the step, which still knows the way there", async () => {
  const state = await stateFor("&from=setup-done");
  expect(await backTo({ code: "c", state })).toBe("/setup/calendar?from=done&success=true");
  expect(await backTo({ error: "access_denied", state })).toBe("/setup/calendar?from=done&error=access_denied");
  pinSet = true;
  const start = await authRoute(get(`/api/google/auth?family_id=${STUB_FAMILY_ID}&from=setup-done`));
  expect(start.headers.get("location")).toBe("http://localhost:3000/setup/calendar?from=done&error=pin_required");
});

test("a PIN not entered on this device: refused before and after Google, back where it started", async () => {
  const state = await stateFor("&from=setup");
  pinSet = true;
  const start = async (from: string) =>
    (await authRoute(get(`/api/google/auth?family_id=${STUB_FAMILY_ID}${from}`))).headers.get("location");
  expect(await start("&from=setup")).toBe("http://localhost:3000/setup/calendar?error=pin_required");
  expect(await start("")).toBe("http://localhost:3000/settings/google?error=pin_required");
  expect(await backTo({ code: "c", state })).toBe("/setup/calendar?error=pin_required");
  expect(savedGoogle()).toBeUndefined();
});

test("started in Settings: back in Settings, and a first connection keeps itself up to date there too", async () => {
  const state = await stateFor("");
  expect(await backTo({ code: "c", state })).toBe("/settings/google?success=true");
  expect(savedGoogle()).toMatchObject({ auto_sync: true });
});

test("automatic sync switched off before stays off when reconnecting from the wizard", async () => {
  stored = { auto_sync: false };
  expect(await backTo({ code: "c", state: await stateFor("&from=setup") })).toBe("/setup/calendar?success=true");
  expect(savedGoogle()).toMatchObject({ auto_sync: false });
});

test("anything else named as the start leads to Settings, never to an address", async () => {
  for (const from of ["https://evil.example", "/setup/calendar", "__proto__", "constructor"]) {
    const state = await stateFor(`&from=${encodeURIComponent(from)}`);
    expect(await backTo({ error: "access_denied", state }), from).toBe("/settings/google?error=access_denied");
    const forged = Buffer.from(JSON.stringify({ nonce: "n", from })).toString("base64");
    expect(await backTo({ error: "access_denied", state: forged }), from).toBe("/settings/google?error=access_denied");
  }
  expect(await backTo({ code: "c", state: "not a state" })).toBe("/settings/google?error=invalid_state");
});

test("an answer counts only in the browser that started the connection", async () => {
  for (const from of ["", "&from=setup"]) {
    const page = from ? "/setup/calendar" : "/settings/google";
    const state = await stateFor(from);
    const mine = connection;
    connection = undefined;
    expect(await backTo({ code: "c", state })).toBe(`${page}?error=invalid_state`);
    await stateFor(from);
    expect(connection).not.toBe(mine);
    expect(await backTo({ code: "c", state })).toBe(`${page}?error=invalid_state`);
  }
  // A state that names the family, as they used to, is not one of ours.
  const old = Buffer.from(JSON.stringify({ family_id: STUB_FAMILY_ID })).toString("base64");
  expect(await backTo({ code: "c", state: old })).toBe("/settings/google?error=invalid_state");
  expect(savedGoogle()).toBeUndefined();
});

test("the connection cookie: for the callback alone, not for scripts, and gone once used", async () => {
  const start = await authRoute(get(`/api/google/auth?family_id=${STUB_FAMILY_ID}`));
  expect(start.cookies.get(GOOGLE_STATE_COOKIE)).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/api/google/callback", maxAge: 1800 });
  const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
  expect(Buffer.from(state, "base64").toString()).not.toContain(STUB_FAMILY_ID);
  connection = start.cookies.get(GOOGLE_STATE_COOKIE)!.value;
  const done = await callbackRoute(get(`/api/google/callback?${new URLSearchParams({ code: "c", state })}`));
  expect(done.headers.get("location")).toContain("success=true");
  expect(done.cookies.get(GOOGLE_STATE_COOKIE)).toMatchObject({ value: "", path: "/api/google/callback", maxAge: 0 });
});

test("with GOOGLE_REDIRECT_URI on another host, the connection starts there, once", async () => {
  const before = process.env.GOOGLE_REDIRECT_URI;
  process.env.GOOGLE_REDIRECT_URI = "https://family.example/api/google/callback";
  try {
    const first = await authRoute(get(`/api/google/auth?family_id=${STUB_FAMILY_ID}&from=setup&contacts=1`));
    expect(first.cookies.get(GOOGLE_STATE_COOKIE)).toBeUndefined();
    expect(first.headers.get("location")).toBe(
      `https://family.example/api/google/auth?family_id=${STUB_FAMILY_ID}&from=setup&contacts=1&moved=1`,
    );
    // Behind a proxy that hides the host it still looks like another one.
    const second = await authRoute(get(`/api/google/auth?family_id=${STUB_FAMILY_ID}&moved=1`));
    expect(new URL(second.headers.get("location")!).hostname).toBe("accounts.google.com");
    expect(second.cookies.get(GOOGLE_STATE_COOKIE)?.value).toBeTruthy();
    const stranger = await authRoute(new NextRequest("http://localhost:3000/api/google/auth?moved=1"));
    expect(stranger.headers.get("location")).toBe("http://localhost:3000/settings/google?error=not_authenticated");
  } finally {
    if (before === undefined) delete process.env.GOOGLE_REDIRECT_URI;
    else process.env.GOOGLE_REDIRECT_URI = before;
  }
});
