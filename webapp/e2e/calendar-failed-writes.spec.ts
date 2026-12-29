import { test, expect } from "@playwright/test";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { NextRequest } from "next/server";
import { POST as addCaldav } from "../src/app/api/caldav/calendars/route";
import { POST as cronIcs } from "../src/app/api/cron/sync-ics/route";
import { syncFamilyIcsCalendars, syncIcsCalendar } from "../src/lib/ics-sync";
import { syncAllCaldavCalendars, syncFamilyCaldavCalendars } from "../src/lib/caldav-sync";
import { FAILED_WRITE_ATTEMPTS } from "../src/lib/calendar-full-read";
import { hashToken, SESSION_COOKIE } from "../src/lib/session";
import { calendarSourceStatus } from "../src/lib/calendar-source-status";

/**
 * An event the database did not take used to be counted as saved, and the
 * feed's change token was stored with it: the next runs heard "unchanged" and
 * the event was missing for up to a week, under a fresh sync time. The same
 * token hid a change of the sync range. And a feed that could not be read said
 * so only in the server's log.
 *
 * The real syncs run here against one small HTTP server that is the database,
 * the ICS feed and the CalDAV server.
 */

type Row = Record<string, any>;
const FAMILY = "c1a0de00-0139-4000-8000-00000000f001";
const CAL = "c1a0de00-0139-4000-8000-00000000ca01";

/** The feed's address on the home network; the server's own is refused for feeds. */
const FEED = "http://192.168.178.20";
const realFetch = globalThis.fetch;

let server: Server;
let base = "";
let tables: Record<string, Row[]> = {};
/** The database refuses these. */
let refuse: (method: string, table: string, body: Row, query: URLSearchParams) => { status: number; code: string } | null = () => null;
let feed: { status: number; token: string; uids: string[] } = { status: 200, token: "", uids: [] };
/** Reads of the events table. */
let eventReads = 0;
/** Full reads the calendar's server answered. */
let fullReads = 0;

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "");
const ics = (uids: string[]) => [
  "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//claude//test//EN",
  ...uids.flatMap((uid) => ["BEGIN:VEVENT", `UID:${uid}`, `SUMMARY:Termin ${uid}`,
    `DTSTART:${inDays(uid === "far" ? 200 : 5)}T090000Z`, `DTEND:${inDays(uid === "far" ? 200 : 5)}T100000Z`, "END:VEVENT"]),
  "END:VCALENDAR", "",
].join("\r\n");

function database(req: IncomingMessage, res: ServerResponse, url: URL, body: string) {
  const table = url.pathname.split("/").pop()!;
  const method = req.method!;
  const payload: Row = body ? JSON.parse(body) : {};
  const answer = (status: number, value?: unknown) =>
    res.writeHead(status, { "content-type": "application/json" }).end(value === undefined ? undefined : JSON.stringify(value));
  // Not the look for changes still to be sent.
  if (method === "GET" && table === "events" && !url.searchParams.has("unsent_at")) eventReads++;
  // New events come many to a request: one that is refused refuses them all.
  const refused = [payload].flat().map((one) => refuse(method, table, one, url.searchParams)).find(Boolean);
  if (refused) return answer(refused.status, { code: refused.code, message: "refused by the test", details: null, hint: null });
  const rows = (tables[table] ??= []);
  const hit = rows.filter((r) => [...url.searchParams].every(([column, f]) => {
    if (f.startsWith("eq.")) return String(r[column]) === f.slice(3);
    if (f.startsWith("like.")) return String(r[column]).startsWith(f.slice(5).replace(/[%*]$/, ""));
    if (f === "not.is.null") return r[column] != null;
    return true;
  }));
  if (method === "POST") {
    for (const one of [payload].flat()) rows.push({ id: `row-${rows.length + 1}-${Date.now()}`, ...one });
    return answer(201, req.headers.accept?.includes("vnd.pgrst.object") ? rows.at(-1) : undefined);
  }
  if (method === "PATCH") { hit.forEach((r) => Object.assign(r, payload)); return answer(204); }
  if (method === "DELETE") { tables[table] = rows.filter((r) => !hit.includes(r)); return answer(204); }
  if (!req.headers.accept?.includes("vnd.pgrst.object")) return answer(200, hit);
  return hit.length === 1 ? answer(200, hit[0]) : answer(406, { code: "PGRST116", message: "0 rows", details: "The result contains 0 rows", hint: null });
}

function caldav(req: IncomingMessage, res: ServerResponse) {
  const multi = (inner: string) => res.writeHead(207, { "content-type": "application/xml" }).end(
    `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/">${inner}</d:multistatus>`);
  const response = (href: string, props: string) =>
    `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  if (feed.status !== 200) return void res.writeHead(feed.status).end();
  if (req.method === "REPORT") {
    fullReads++;
    return multi(feed.uids.map((uid) => response(`/dav/cal/${uid}.ics`,
      `<d:getetag>"${uid}"</d:getetag><c:calendar-data>${ics([uid])}</c:calendar-data>`)).join(""));
  }
  return multi(response(new URL(req.url!, base).pathname,
    `<d:current-user-principal><d:href>/dav/me/</d:href></d:current-user-principal><c:calendar-home-set><d:href>/dav/</d:href></c:calendar-home-set><cs:getctag>${feed.token}</cs:getctag>`));
}

const ENV = ["POSTGREST_URL", "TIEDENWERK_SERVICE_ROLE_KEY", "CRON_SECRET"] as const;
const before: Record<string, string | undefined> = {};

test.beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const url = new URL(req.url!, base);
      if (["PROPFIND", "REPORT"].includes(req.method!) || url.pathname.startsWith("/.well-known")) return void caldav(req, res);
      if (url.pathname !== "/feed.ics") return void database(req, res, url, body);
      if (feed.status !== 200) return void res.writeHead(feed.status).end();
      if (req.headers["if-none-match"] === feed.token) return void res.writeHead(304).end();
      fullReads++;
      res.writeHead(200, { "content-type": "text/calendar", etag: feed.token }).end(ics(feed.uids));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    String(input).startsWith(`${FEED}/`)
      ? realFetch(String(input).replace(FEED, base), { headers: init?.headers, signal: init?.signal, redirect: init?.redirect })
      : realFetch(input, init)) as typeof fetch;
  for (const k of ENV) before[k] = process.env[k];
  process.env.POSTGREST_URL = base;
  process.env.TIEDENWERK_SERVICE_ROLE_KEY ??= "failed-writes-stub-key";
  process.env.CRON_SECRET = "failed-writes-cron";
});
test.afterAll(() => {
  globalThis.fetch = realFetch;
  for (const k of ENV) {
    if (before[k] === undefined) delete process.env[k];
    else process.env[k] = before[k];
  }
  server.closeAllConnections();
  server.close();
});

const calendar = () => tables.calendars[0];
const titles = () => tables.events.map((e) => e.title).sort();
const setRange = (days: number) => { tables.settings = [{ family_id: FAMILY, key: "calendar_sync_range", value: days }]; };
const range = () => tables.settings[0].value as number;
/** The database cannot read this setting, for one family or for all. */
const refuseSetting = (key: string, family?: string) => {
  refuse = (_m, table, _b, query) =>
    table === "settings" && query.get("key") === `eq.${key}` && (!family || query.get("family_id") === `eq.${family}`)
      ? { status: 500, code: "XX000" }
      : null;
};
const cronIcsRun = async () =>
  (await cronIcs(new NextRequest("http://localhost:3000/api/cron/sync-ics", {
    method: "POST", headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
  }))).json();

interface Source {
  name: string;
  errorColumn: "ics_last_error" | "caldav_last_error";
  row: () => Row;
  /** One scheduled run, as the cron job makes it. */
  scheduled: () => Promise<{ success: boolean; error?: string; created?: number }>;
  syncNow: () => Promise<{ failed: number }>;
  /** The scheduled job over all families. */
  allFamilies: () => Promise<{ succeeded: number; failed: number }>;
}
const SOURCES: Source[] = [
  {
    name: "ICS",
    errorColumn: "ics_last_error",
    row: () => ({ ics_url: `${FEED}/feed.ics`, caldav_url: null }),
    scheduled: () => syncIcsCalendar(CAL, calendar().ics_url, calendar().ics_etag ?? null, null, [], range()),
    syncNow: () => syncFamilyIcsCalendars(FAMILY),
    allFamilies: cronIcsRun,
  },
  {
    name: "CalDAV",
    errorColumn: "caldav_last_error",
    row: () => ({ ics_url: null, caldav_url: `${base}/dav/cal/`, caldav_server_url: `${base}/dav/` }),
    scheduled: async () => (await syncAllCaldavCalendars()).results[0],
    syncNow: () => syncFamilyCaldavCalendars(FAMILY),
    allFamilies: () => syncAllCaldavCalendars(),
  },
];

for (const source of SOURCES) {
  test.describe(source.name, () => {
    test.beforeEach(() => {
      refuse = () => null;
      fullReads = 0;
      feed = { status: 200, token: '"v1"', uids: ["a", "b"] };
      if (source.name === "CalDAV") feed.token = "v1";
      tables = {
        calendars: [{ id: CAL, family_id: FAMILY, person_id: null, ...source.row() }],
        events: [],
        integration_secrets: [{ family_id: FAMILY, key: `caldav:${CAL}`, value: { username: "claude", password: "stub" } }],
      };
      setRange(60);
    });
    const reads = async (run: () => Promise<unknown>) => {
      const from = fullReads;
      await run();
      return fullReads > from;
    };
    const refuseB = () => {
      refuse = (method, table, body) =>
        table === "events" && method === "POST" && body.title === "Termin b" ? { status: 400, code: "23514" } : null;
    };

    test("a sync that worked is trusted: the next run reads nothing", async () => {
      expect(await source.scheduled()).toMatchObject({ success: true, created: 2 });
      expect(titles()).toEqual(["Termin a", "Termin b"]);
      expect(await reads(source.scheduled)).toBe(false);
      expect(calendar()[source.errorColumn]).toBeNull();
      expect(calendar().last_synced_at).toBeTruthy();
    });

    test("a full read asks for the stored events once, however many there are", async () => {
      for (const n of [3, 40]) {
        feed.uids = Array.from({ length: n }, (_, i) => `e${i}`);
        for (const created of [n === 3 ? 3 : 37, 0]) {
          Object.assign(calendar(), { last_full_sync_at: null });
          eventReads = 0;
          expect(await source.scheduled()).toMatchObject({ success: true, synced: n, created, updated: 0, deleted: 0 });
          expect(eventReads).toBe(1);
        }
      }
    });

    test("an event that could not be saved is reported, and saved by the next run", async () => {
      refuseB();
      expect(await source.scheduled()).toMatchObject({ success: false, error: "not_saved", created: 1 });
      expect(calendar()[source.errorColumn]).toBe("not_saved");
      expect(calendar().last_synced_at).toBeFalsy();
      refuse = () => null;
      expect(await source.scheduled()).toMatchObject({ success: true, created: 1 });
      expect(titles()).toEqual(["Termin a", "Termin b"]);
      expect(calendar()).toMatchObject({ [source.errorColumn]: null, sync_write_failures: 0 });
    });

    test("a failed lookup, update and delete are noticed too", async () => {
      await source.scheduled();
      const again = () => Object.assign(calendar(), { last_full_sync_at: null });
      for (const [what, method] of [["lookup", "GET"], ["update", "PATCH"], ["delete", "DELETE"]]) {
        again();
        if (what === "update") tables.events[0].title = "old title";
        if (what === "delete") feed.uids = ["a"];
        refuse = (m, table) => (table === "events" && m === method ? { status: 500, code: "XX000" } : null);
        expect(await source.scheduled(), what).toMatchObject({ success: false, created: 0, updated: 0, deleted: 0 });
        expect(tables.events, what).toHaveLength(2);
        refuse = () => null;
        expect(await source.scheduled(), what).toMatchObject({ success: true });
      }
      expect(titles()).toEqual(["Termin a"]);
    });

    test("an event stored by another run in between is no failure", async () => {
      refuse = (method, table) => (table === "events" && method === "POST" ? { status: 409, code: "23505" } : null);
      expect(await source.scheduled()).toMatchObject({ success: true, created: 0 });
    });

    test("an event the database never takes does not make every run a full read", async () => {
      refuseB();
      const full: boolean[] = [];
      for (let i = 0; i < 10; i++) full.push(await reads(source.scheduled));
      expect(full.filter(Boolean)).toHaveLength(FAILED_WRITE_ATTEMPTS);
      expect(full.slice(FAILED_WRITE_ATTEMPTS)).not.toContain(true);
      // Still said, and not passed off as synced.
      expect(calendar()[source.errorColumn]).toBe("not_saved");
      expect(calendar().last_synced_at).toBeFalsy();

      // The weekly read tries once, not three more times.
      calendar().last_full_sync_at = calendar().history_full_sync_at = new Date(Date.now() - 8 * 86_400_000).toISOString();
      expect(await reads(source.scheduled)).toBe(true);
      expect(await reads(source.scheduled)).toBe(false);

      // "Sync now" always tries.
      refuse = () => null;
      expect(await reads(async () => expect(await source.syncNow()).toMatchObject({ failed: 0 }))).toBe(true);
      expect(titles()).toEqual(["Termin a", "Termin b"]);
      expect(calendar()[source.errorColumn]).toBeNull();
    });

    test("another sync range is read at the next run, although nothing changed there", async () => {
      feed.uids = ["a", "far"];
      await source.scheduled();
      expect(titles()).toEqual(["Termin a"]);
      setRange(365);
      expect(await source.syncNow()).toMatchObject({ failed: 0 });
      expect(titles()).toEqual(["Termin a", "Termin far"]);
      expect(await reads(source.scheduled)).toBe(false);
    });

    test("a range that cannot be read stops the sync instead of cutting the calendar to 60 days", async () => {
      feed.uids = ["a", "far"];
      setRange(365);
      await source.syncNow();
      refuseSetting("calendar_sync_range");
      await expect(source.syncNow()).rejects.toThrow(/sync range/);
      expect(titles()).toEqual(["Termin a", "Termin far"]);
    });

    test("person rules that cannot be read stop the sync, and the events keep their person", async () => {
      tables.settings.push({
        family_id: FAMILY,
        key: "google_calendar",
        value: { mapping_rules: [{ id: "r1", person_id: "p1", match_type: "contains", pattern: "Termin", priority: 1 }] },
      });
      const persons = () => tables.events.map((e) => e.person_id);
      await source.syncNow();
      expect(persons()).toEqual(["p1", "p1"]);
      calendar().last_full_sync_at = null;
      refuseSetting("google_calendar");
      await expect(source.syncNow()).rejects.toThrow(/person rules/);
      expect(persons()).toEqual(["p1", "p1"]);
      expect(await source.allFamilies()).toMatchObject({ succeeded: 0, failed: 1 });
      expect(persons()).toEqual(["p1", "p1"]);
      refuse = () => null;
      expect(await source.syncNow()).toMatchObject({ failed: 0 });
      expect(persons()).toEqual(["p1", "p1"]);
    });

    test("one family whose settings cannot be read does not stop the others", async () => {
      const OTHER = "c1a0de00-0139-4000-8000-00000000f002";
      const otherCal = "c1a0de00-0139-4000-8000-00000000ca02";
      tables.calendars.push({ id: otherCal, family_id: OTHER, person_id: null, ...source.row() });
      tables.integration_secrets.push({ family_id: OTHER, key: `caldav:${otherCal}`, value: { username: "claude", password: "stub" } });
      for (const key of ["calendar_sync_range", "google_calendar"]) {
        tables.events = [];
        tables.calendars.forEach((c) => Object.assign(c, { ics_etag: null, caldav_ctag: null, last_full_sync_at: null }));
        refuseSetting(key, FAMILY);
        expect(await source.allFamilies(), key).toMatchObject({ succeeded: 1, failed: 1 });
        expect(tables.events.map((e) => e.calendar_id), key).toEqual([otherCal, otherCal]);
        expect(calendar()[source.errorColumn], "said in the settings").toBe("settings_unread");
        expect(tables.calendars[1][source.errorColumn]).toBeNull();
      }
      refuse = () => null;
      expect(await source.allFamilies()).toMatchObject({ succeeded: 2, failed: 0 });
      expect(calendar()[source.errorColumn]).toBeNull();
    });

    test("a calendar that cannot be read says so, and stops saying it once it can", async () => {
      await source.scheduled();
      feed.status = source.name === "ICS" ? 404 : 500;
      expect(await source.scheduled()).toMatchObject({ success: false });
      const said = calendar()[source.errorColumn];
      if (source.name === "ICS") expect(said).toBe("not_found");
      else expect(said).toBeTruthy();
      expect(titles(), "the events stay").toEqual(["Termin a", "Termin b"]);
      feed.status = 200;
      expect(await reads(source.scheduled), "nothing changed there").toBe(false);
      expect(calendar()[source.errorColumn]).toBeNull();
    });
  });
}

test("a CalDAV calendar whose settings cannot be read is not half added", async () => {
  feed = { status: 200, token: "v1", uids: ["a"] };
  tables = {
    calendars: [], events: [], settings: [], integration_secrets: [],
    device_sessions: [{
      id: "s1", family_id: FAMILY, device_id: "d1", token_hash: hashToken("claude-token"), revoked_at: null,
      expires_at: new Date(Date.now() + 86_400_000).toISOString(), last_used_at: new Date().toISOString(), settings_unlocked_until: null,
    }],
  };
  const add = () => addCaldav(new NextRequest("http://localhost:3000/api/caldav/calendars", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3000", cookie: `${SESSION_COOKIE}=claude-token` },
    body: JSON.stringify({
      family_id: FAMILY, name: "claude", server_url: `${base}/dav/`, calendar_url: `${base}/dav/cal/`, username: "claude", password: "stub",
    }),
  }));
  refuseSetting("calendar_sync_range");
  expect((await add()).status).toBe(500);
  expect(tables.calendars).toEqual([]);
  expect(tables.integration_secrets).toEqual([]);
  refuse = () => null;
  const res = await add();
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ ok: true, sync: { success: true, created: 1 } });
});

test("an address that is none is not repeated in the log or the result", async () => {
  const logged: string[] = [];
  const real = console.error;
  console.error = (...a: unknown[]) => void logged.push(a.map(String).join(" "));
  tables = { calendars: [{ id: CAL, family_id: FAMILY }], events: [], settings: [] };
  refuse = () => null;
  try {
    const result = await syncIcsCalendar(CAL, "https://exa mple.test/private-abc123/basic.ics", null, null, []);
    expect(result).toMatchObject({ success: false, error: "bad_url" });
  } finally {
    console.error = real;
  }
  expect(logged.join("\n")).toContain("bad_url");
  expect(logged.join("\n")).not.toContain("abc123");
  expect(calendar().ics_last_error).toBe("bad_url");
});

test("one status for the settings index, the calendar page and the diagnostics", () => {
  const row = { ics_url: null, ics_last_error: null, caldav_url: null, caldav_last_error: null };
  const feedRow = { ...row, ics_url: "https://ics.invalid/a.ics" };
  const dav = { ...row, caldav_url: "https://dav.invalid/a/" };
  expect(calendarSourceStatus(null, undefined)).toMatchObject({ connected: false, failing: false });
  expect(calendarSourceStatus(null, [row]), "a local calendar is no source").toMatchObject({ connected: false });
  expect(calendarSourceStatus(null, [feedRow])).toMatchObject({ connected: true, failing: false, ics: { count: 1, failing: false } });
  expect(calendarSourceStatus(null, [dav])).toMatchObject({ connected: true, failing: false });
  expect(calendarSourceStatus(null, [feedRow, { ...feedRow, ics_last_error: "not_found" }]))
    .toMatchObject({ failing: true, ics: { count: 2, failing: true }, caldav: { failing: false } });
  expect(calendarSourceStatus(null, [{ ...dav, caldav_last_error: "x" }])).toMatchObject({ failing: true, caldav: { failing: true } });
  expect(calendarSourceStatus({ access_token: "t", needs_reauth: true }, [])).toMatchObject({ connected: true, failing: true });
  expect(calendarSourceStatus({ access_token: "t", failed_calendars: [{}] }, [])).toMatchObject({ failing: true });
  expect(calendarSourceStatus({ access_token: "t", failed_calendars: [] }, [])).toMatchObject({ failing: false });
  const whole = { access_token: "t", failed_calendars: [], auto_sync_error: "Token refresh failed" };
  expect(calendarSourceStatus({ ...whole, auto_sync: true }, []), "failed as a whole").toMatchObject({ failing: true });
  expect(calendarSourceStatus({ ...whole, auto_sync: false }, []), "the Google page hides it too").toMatchObject({ failing: false });
  expect(calendarSourceStatus({ needs_reauth: true }, []), "disconnected").toMatchObject({ failing: false });
});
