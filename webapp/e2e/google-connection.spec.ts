import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { google } from "../src/lib/google-apis";
import { getGoogleOAuth2Client } from "../src/lib/google-calendar-auth";
import { saveGoogleSyncStatus, withStoredSyncStatus } from "../src/lib/google-sync-status";
import { createAdminClient } from "../src/lib/db/server";
import { connectPeople, contactsErrorKind } from "../src/lib/google-contacts-sync";
import { syncUpdatedCalendarEvent } from "../src/lib/calendar-write-through";
import { GET as listCalendars, POST as saveCalendars } from "../src/app/api/google/calendars/route";
import { PATCH as editEvent } from "../src/app/api/google/events/route";
import { POST as syncNow } from "../src/app/api/google/sync/route";
import { POST as scheduledSync } from "../src/app/api/cron/google-sync/route";
import { PUT as putSetting } from "../src/app/api/settings/route";
import { STUB_DB_ORIGIN, STUB_FAMILY, installRouteDbStub, routeDbAnswer, rows, stubCookie } from "./helpers/route-db-stub";

/**
 * One Google connection, whoever uses it. Four copies refreshed the token, and
 * only the two syncs noticed that Google no longer accepts it: a calendar list
 * or an edited event just said "not connected", and nobody was asked to
 * connect again until a sync had failed.
 *
 * And one writer at a time on the setting: the sync's status and the family's
 * choices are one value, read and written back whole.
 *
 * The routes run in process against a stand-in database that keeps the setting.
 */

installRouteDbStub();

const CRON_SECRET = "claude-google-connection-cron";
const realFetch = globalThis.fetch;
const realRefresh = google.auth.OAuth2.prototype.refreshAccessToken;
const cronBefore = process.env.CRON_SECRET;
type Setting = Record<string, any>;
const stored = () => rows.settings[0].value as Setting;
const HOUR = 3_600_000;
let refreshes = 0;
/** What a refresh does; null: Google gives a new token. */
let refreshFails: Error | null = null;
/** How long the database takes to answer a read of the setting. */
let slowReads = 0;

test.beforeEach(() => {
  refreshes = 0;
  refreshFails = null;
  slowReads = 0;
  process.env.CRON_SECRET = CRON_SECRET;
  google.auth.OAuth2.prototype.refreshAccessToken = (async () => {
    refreshes++;
    if (refreshFails) throw refreshFails;
    return { credentials: { access_token: "fresh", expiry_date: Date.now() + HOUR }, res: null };
  }) as unknown as typeof realRefresh;
  rows.settings.push({
    family_id: STUB_FAMILY, key: "google_calendar",
    value: { auto_sync: true, enabled_calendars: ["school@g"], mapping_rules: [], expiry_date: Date.now() - HOUR },
  });
  rows.integration_secrets.push({ family_id: STUB_FAMILY, key: "google_calendar", value: { access_token: "old", refresh_token: "r" } });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.origin === STUB_DB_ORIGIN && url.pathname.endsWith("/settings")) {
      const headers = { "content-type": "application/json" };
      const mine = url.searchParams.get("key") === null || url.searchParams.get("key") === "eq.google_calendar";
      if (["PATCH", "POST"].includes(init?.method ?? "GET")) {
        rows.settings[0].value = JSON.parse(String(init?.body)).value;
        return new Response(JSON.stringify(rows.settings[0]), { status: 200, headers });
      }
      const found = mine ? rows.settings.map((r) => ({ family_id: r.family_id, value: structuredClone(r.value) })) : [];
      if (slowReads) await new Promise((r) => setTimeout(r, slowReads));
      const single = new Headers(init?.headers).get("accept")?.includes("vnd.pgrst.object");
      return new Response(JSON.stringify(single ? found[0] : found), { status: 200, headers });
    }
    return routeDbAnswer(input, init) ?? new Response("{}", { status: 404 });
  }) as typeof fetch;
});
test.afterEach(() => {
  globalThis.fetch = realFetch;
  google.auth.OAuth2.prototype.refreshAccessToken = realRefresh;
  if (cronBefore === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = cronBefore;
});

const request = (path: string, method: string, body?: unknown, headers: Record<string, string> = { cookie: stubCookie }) =>
  new NextRequest(`http://localhost${path}`, {
    method, ...(body ? { body: JSON.stringify(body) } : {}), headers: { "content-type": "application/json", ...headers },
  });
const list = () => listCalendars(request(`/api/google/calendars?family_id=${STUB_FAMILY}`, "GET"));
const USERS: Record<string, () => Promise<unknown>> = {
  "the calendar list": list,
  "an edited event": () => editEvent(request("/api/google/events", "PATCH", { family_id: STUB_FAMILY, event_id: "e", title: "x" })),
  "Sync now": () => syncNow(request("/api/google/sync", "POST", { family_id: STUB_FAMILY })),
  "the scheduled sync": () => scheduledSync(request("/api/cron/google-sync", "POST", {}, { authorization: `Bearer ${CRON_SECRET}` })),
};
const dead = () => Object.assign(new Error("invalid_grant"), { response: { data: { error: "invalid_grant" } } });

for (const [who, use] of Object.entries(USERS)) {
  test(`${who} asks for a reconnect when Google no longer accepts the connection`, async () => {
    refreshFails = dead();
    await use();
    expect(refreshes).toBe(1);
    expect(stored()).toMatchObject({ needs_reauth: true, enabled_calendars: ["school@g"], auto_sync: true });
  });

  test(`${who} does not ask for one after a failure that may pass`, async () => {
    refreshFails = new Error("socket hang up");
    await use();
    expect(refreshes).toBe(1);
    expect(stored().needs_reauth ?? false).toBe(false);
  });
}

test("a refreshed token is refreshed once, and clears the request to reconnect", async () => {
  rows.settings[0].value = { ...stored(), needs_reauth: true };
  expect((await getGoogleOAuth2Client(STUB_FAMILY)).status).toBe("ok");
  expect(stored()).toMatchObject({ needs_reauth: false, enabled_calendars: ["school@g"] });
  expect(stored().expiry_date).toBeGreaterThan(Date.now());
  expect(JSON.stringify(stored()), "no token in the settings row").not.toContain("fresh");
  await getGoogleOAuth2Client(STUB_FAMILY);
  expect(refreshes).toBe(1);
});

test("the contacts sync says failed, not reconnect, when the refresh failed for now", async () => {
  refreshFails = new Error("socket hang up");
  const thrown = await connectPeople(STUB_FAMILY).then(() => null, (e: unknown) => e);
  expect(thrown).not.toBeNull();
  expect(contactsErrorKind(thrown)).toBe("failed");
  refreshFails = dead();
  expect(await connectPeople(STUB_FAMILY)).toBeNull();
});

test("a calendar ticked while a sync writes its status stays ticked, and the status is kept", async () => {
  slowReads = 30;
  const [saved] = await Promise.all([
    saveCalendars(request("/api/google/calendars", "POST", { family_id: STUB_FAMILY, enabled_calendars: ["school@g", "club@g"] })),
    saveGoogleSyncStatus(createAdminClient(), STUB_FAMILY, { last_sync: "2026-12-20T10:00:00.000Z" }),
    saveGoogleSyncStatus(createAdminClient(), STUB_FAMILY, { needs_reauth: true }),
  ]);
  expect(saved.status).toBe(200);
  expect(stored()).toMatchObject({ enabled_calendars: ["school@g", "club@g"], last_sync: "2026-12-20T10:00:00.000Z", needs_reauth: true });
});

test("a settings page saves its rule, not the sync status it read before", async () => {
  const read = { ...stored(), auto_sync_error: "Token refresh failed", last_sync: "2026-12-01T00:00:00.000Z" };
  const now = Date.now() + HOUR;
  rows.settings[0].value = { ...stored(), expiry_date: now, last_sync: "2026-12-20T10:00:00.000Z" };
  const rule = { id: "r1", person_id: "p1", match_type: "contains", pattern: "Fußball", priority: 1 };
  const res = await putSetting(request("/api/settings", "PUT", {
    family_id: STUB_FAMILY, key: "google_calendar", value: { ...read, access_token: "__secret_stored__", mapping_rules: [rule] },
  }));
  expect(res.status).toBe(200);
  expect(stored()).toEqual({
    auto_sync: true, enabled_calendars: ["school@g"], mapping_rules: [rule], expiry_date: now, last_sync: "2026-12-20T10:00:00.000Z",
  });
});

test("a value for a setting that is not stored yet is kept as sent", () => {
  expect(withStoredSyncStatus({ mapping_rules: [] }, null)).toEqual({ mapping_rules: [] });
});

test("an event without a title does not get our placeholder as one on Google", async () => {
  const sent: unknown[] = [];
  const calendar = { id: "c", google_calendar_id: "g@g", caldav_url: null, ics_url: null } as never;
  const event = (title: string) => ({
    id: "e", calendar_id: "c", google_event_id: "g1", title, description: null, location: null, caldav_href: null, caldav_etag: null,
    start_at: "2026-12-20T10:00:00Z", end_at: "2026-12-20T11:00:00Z", all_day: false,
  });
  const deps = { googleEvents: async () => ({ patch: async (p: any) => void sent.push(p.requestBody.summary), delete: async () => undefined }) } as never;
  for (const title of ["(untitled)", "Zahnarzt"]) await syncUpdatedCalendarEvent("fam", calendar, event(title), undefined, "UTC", deps);
  expect(sent).toEqual(["", "Zahnarzt"]);
});
