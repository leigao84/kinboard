import { test, expect } from "@playwright/test";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { FIRST_READ_MAX_EVENTS, HISTORY_READ_TRIES } from "../src/lib/calendar-history";
import { syncAllCaldavCalendars } from "../src/lib/caldav-sync";
import { syncIcsCalendar } from "../src/lib/ics-sync";

/**
 * The past of a subscribed calendar (#901). A sync asks for the last 30 days
 * and used to delete every stored event older than that. Now those stay; an
 * event deleted at its source inside the window still goes, a changed series
 * leaves no old dates behind, and a new calendar is read a year back once.
 *
 * The real syncs run against one HTTP server that is the database, the feed
 * and the CalDAV server.
 */

type Row = Record<string, any>;
const CAL = "c1a0de00-0158-4000-8000-00000000ca01";
const FAMILY = "c1a0de00-0158-4000-8000-00000000f001";
const FEED = "http://192.168.178.21";
const DAY = 86_400_000;
const realFetch = globalThis.fetch;

let server: Server;
let base = "";
let tables: Record<string, Row[]> = {};
let inserts = 0;
/** The source's events, one VEVENT text each; a series is one. */
let source: { uid: string; text: string; from: number; to: number }[] = [];
/** The CalDAV server gives up on ranges that begin longer ago than this. */
let oldestAnswered = Infinity;

const at = (days: number, hour = 9) => new Date(Math.floor(Date.now() / DAY) * DAY + days * DAY + hour * 3_600_000);
const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d+/g, "");
const single = (uid: string, days: number, title = `Termin ${uid}`) => ({
  uid, from: days, to: days,
  text: ["BEGIN:VEVENT", `UID:${uid}`, `SUMMARY:${title}`, `DTSTART:${stamp(at(days))}`, `DTEND:${stamp(at(days, 10))}`, "END:VEVENT"].join("\r\n"),
});
const allDay = (uid: string, days: number, title: string) => {
  const date = (d: number) => at(d).toISOString().slice(0, 10).replaceAll("-", "");
  return { uid, from: days, to: days, text: ["BEGIN:VEVENT", `UID:${uid}`, `SUMMARY:${title}`, `DTSTART;VALUE=DATE:${date(days)}`, `DTEND;VALUE=DATE:${date(days + 1)}`, "END:VEVENT"].join("\r\n") };
};
/** Runs `body` with the clock `ms` ahead. */
async function later<T>(ms: number, body: () => Promise<T>): Promise<T> {
  const RealDate = Date;
  globalThis.Date = class extends RealDate {
    constructor(...args: unknown[]) {
      super(...((args.length ? args : [RealDate.now() + ms]) as [number]));
    }
    static now() { return RealDate.now() + ms; }
  } as DateConstructor;
  try {
    return await body();
  } finally {
    globalThis.Date = RealDate;
  }
}
const weekly = (uid: string, firstDay: number, { hour = 15, title = "Turnen", until = 100, more = "" } = {}) => ({
  uid, from: firstDay, to: until,
  text: ["BEGIN:VEVENT", `UID:${uid}`, `SUMMARY:${title}`, `DTSTART:${stamp(at(firstDay, hour))}`, `DTEND:${stamp(at(firstDay, hour + 1))}`,
    `RRULE:FREQ=WEEKLY;UNTIL=${stamp(at(until, 23))}`, ...(more ? [more] : []), "END:VEVENT"].join("\r\n"),
});
const document = (events: { text: string }[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//claude//test//EN", ...events.map((e) => e.text), "END:VCALENDAR", ""].join("\r\n");

function database(req: IncomingMessage, res: ServerResponse, url: URL, body: string) {
  const table = url.pathname.split("/").pop()!;
  const answer = (status: number, value?: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(value === undefined ? undefined : JSON.stringify(value));
  const rows = (tables[table] ??= []);
  const hit = rows.filter((r) => [...url.searchParams].every(([column, f]) => {
    if (f.startsWith("eq.")) return String(r[column]) === f.slice(3);
    if (f.startsWith("gt.")) return String(r[column]) > f.slice(3);
    if (f === "is.null") return r[column] == null;
    if (f === "not.is.null") return r[column] != null;
    return true;
  })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const payload = body ? JSON.parse(body) : {};
  if (req.method === "POST") {
    inserts++;
    for (const one of [payload].flat()) rows.push({ id: `row-${String(rows.length).padStart(6, "0")}-${inserts}`, unsent_at: null, ...one });
    return answer(201);
  }
  if (req.method === "PATCH") { hit.forEach((r) => Object.assign(r, payload)); return answer(204); }
  if (req.method === "DELETE") { tables[table] = rows.filter((r) => !hit.includes(r)); return answer(204); }
  if (!req.headers.accept?.includes("vnd.pgrst.object")) return answer(200, hit.slice(0, Number(url.searchParams.get("limit") ?? 1000)));
  return hit.length === 1 ? answer(200, hit[0]) : answer(406, { code: "PGRST116", message: "0 rows", details: "The result contains 0 rows", hint: null });
}

function caldav(req: IncomingMessage, res: ServerResponse, body: string) {
  const multi = (inner: string) => res.writeHead(207, { "content-type": "application/xml" }).end(
    `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/">${inner}</d:multistatus>`);
  const response = (href: string, props: string) =>
    `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const object = (e: (typeof source)[number]) =>
    response(`/dav/cal/${e.uid}.ics`, `<d:getetag>"${e.uid}"</d:getetag><c:calendar-data>${document([e])}</c:calendar-data>`);
  if (req.method === "REPORT") {
    // The client asks for the range first, then for the objects it was named.
    if (!body.includes("time-range")) return multi(source.filter((e) => body.includes(`/${e.uid}.ics<`)).map(object).join(""));
    const day = (name: string) => {
      const [, y, m, d] = new RegExp(`${name}="(\\d{4})(\\d\\d)(\\d\\d)T`).exec(body)!;
      return (Date.UTC(Number(y), Number(m) - 1, Number(d)) - Math.floor(Date.now() / DAY) * DAY) / DAY;
    };
    const [start, end] = [day("start"), day("end")];
    if (-start > oldestAnswered) return void res.writeHead(507).end();
    // As a server does: whole objects, those that reach into the range.
    return multi(source.filter((e) => e.to >= start && e.from <= end).map(object).join(""));
  }
  return multi(response(new URL(req.url!, base).pathname,
    `<d:current-user-principal><d:href>/dav/me/</d:href></d:current-user-principal><c:calendar-home-set><d:href>/dav/</d:href></c:calendar-home-set>`));
}

const ENV = ["POSTGREST_URL", "TIEDENWERK_SERVICE_ROLE_KEY"] as const;
const before: Record<string, string | undefined> = {};
test.beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const url = new URL(req.url!, base);
      if (["PROPFIND", "REPORT"].includes(req.method!) || url.pathname.startsWith("/.well-known")) return void caldav(req, res, body);
      if (!url.pathname.endsWith(".ics")) return void database(req, res, url, body);
      res.writeHead(200, { "content-type": "text/calendar" }).end(document(source));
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
  process.env.TIEDENWERK_SERVICE_ROLE_KEY ??= "calendar-history-stub-key";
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
const SOURCES = [
  { name: "ICS", prefix: "ics:", row: () => ({ ics_url: `${FEED}/a.ics`, caldav_url: null }), sync: () => syncIcsCalendar(CAL, calendar().ics_url, null, null, []) },
  { name: "CalDAV", prefix: "caldav:", row: () => ({ ics_url: null, caldav_url: `${base}/dav/cal/`, caldav_server_url: `${base}/dav/` }), sync: async () => (await syncAllCaldavCalendars()).results[0] },
];

for (const { name, prefix, row, sync } of SOURCES) {
  test.describe(name, () => {
    test.beforeEach(() => {
      source = [];
      inserts = 0;
      oldestAnswered = Infinity;
      tables = {
        calendars: [{ id: CAL, family_id: FAMILY, person_id: null, ...row() }],
        events: [], settings: [],
        integration_secrets: [{ family_id: FAMILY, key: `caldav:${CAL}`, value: { username: "claude", password: "stub" } }],
      };
    });
    /** An event as an earlier sync left it, `days` from today. */
    const stored = (uid: string, days: number, extra: Row = {}) => tables.events.push({
      id: `old-${tables.events.length}`, calendar_id: CAL, google_event_id: `${prefix}${uid}`, title: `Termin ${uid}`, unsent_at: null,
      start_at: at(days).toISOString(), end_at: at(days, 10).toISOString(), all_day: false, ...extra,
    });
    const alreadyRead = () => Object.assign(calendar(), { history_from: at(-365).toISOString().slice(0, 10), history_reads_left: 0 });
    const days = () => tables.events.map((e) => Math.round((Date.parse(e.start_at) - at(0).getTime()) / DAY)).sort((a, b) => a - b);
    const hours = () => [...new Set(tables.events.map((e) => new Date(e.start_at).getUTCHours()))];

    test("an event older than the window stays; one deleted inside the window goes", async () => {
      alreadyRead();
      for (const d of [-700, -200, -40, -10, 5]) stored(`e${d}`, d);
      source = [single("e5", 5)];
      expect(await sync()).toMatchObject({ success: true, deleted: 1, created: 0 });
      expect(days()).toEqual([-700, -200, -40, 5]);
    });

    test("a new calendar is read a year back once, without a request per event", async () => {
      source = [single("ancient", -500), single("lastYear", -300), single("spring", -100), single("soon", 5), weekly("w", -360)];
      expect(await sync()).toMatchObject({ success: true });
      expect(days()).toEqual(expect.arrayContaining([-300, -100, 5, -360, -353, -3]));
      expect(days()).not.toContain(-500);
      expect(inserts).toBe(1);
      expect(calendar()).toMatchObject({ history_from: new Date(Date.now() - 365 * DAY).toISOString().slice(0, 10), history_reads_left: 0 });
      const all = days();
      expect(await sync()).toMatchObject({ success: true, created: 0, updated: 0, deleted: 0 });
      expect(days()).toEqual(all);
    });

    test("a big calendar's first read takes the newest events and says since when", async () => {
      source = Array.from({ length: 11 }, (_, k) => weekly(`w${k}`, -360 + (k % 7), { hour: 5 + k })).concat(
        Array.from({ length: 2000 }, (_, i) => single(`s${i}`, -40 - (i % 300))));
      await sync();
      expect(tables.events.filter((e) => Date.parse(e.end_at) < Date.now() - 30 * DAY).length).toBeLessThanOrEqual(FIRST_READ_MAX_EVENTS);
      expect(calendar().history_from > new Date(Date.now() - 340 * DAY).toISOString().slice(0, 10)).toBe(true);
    });

    test("a series moved to another time leaves none of its old dates, in the past either", async () => {
      alreadyRead();
      // From day -102, so that no date falls on the day the window begins or ends on.
      source = [weekly("w", -102)];
      await sync();
      for (let d = -102; d < -30; d += 7) stored(`w__${at(d, 15).toISOString()}`, d, { start_at: at(d, 15).toISOString(), end_at: at(d, 16).toISOString() });
      expect(hours()).toEqual([15]);
      const dates = days();
      source = [weekly("w", -102, { hour: 17, title: "Schwimmen" })];
      expect(await sync()).toMatchObject({ success: true });
      expect(hours()).toEqual([17]);
      expect(days()).toEqual(dates);
      expect([...new Set(tables.events.map((e) => e.title))]).toEqual(["Schwimmen"]);
      expect(await sync()).toMatchObject({ created: 0, updated: 0, deleted: 0 });
    });

    test("a date taken out of a series goes from the past too, and the rest is not filled up", async () => {
      alreadyRead();
      for (const d of [-86, -79, -72]) stored(`w__${at(d, 15).toISOString()}`, d, { start_at: at(d, 15).toISOString(), end_at: at(d, 16).toISOString() });
      source = [weekly("w", -100, { more: `EXDATE:${stamp(at(-79, 15))}` })];
      await sync();
      expect(days().filter((d) => d < -60)).toEqual([-86, -72, -65]);
    });

    test("a series that ended or was deleted keeps the dates that took place", async () => {
      alreadyRead();
      for (const d of [-86, -79, -2, 5]) stored(`w__${at(d, 15).toISOString()}`, d, { start_at: at(d, 15).toISOString(), end_at: at(d, 16).toISOString() });
      source = [];
      await sync();
      expect(days()).toEqual([-86, -79]);
    });

    test("a source that gives its events new ids every time leaves one copy when they leave the window", async () => {
      alreadyRead();
      const list = (n: number, prefix: string) => [single(`${prefix}-a-${n}`, -29, "Training"), allDay(`${prefix}-b-${n}`, -29, "Papiertonne")];
      for (let hours = 0; hours <= 96; hours += 3) {
        source = list(hours, "x");
        expect(await later(hours * 3_600_000, sync)).toMatchObject({ success: true });
        expect(tables.events.map((e) => e.title).sort(), `${hours} hours on`).toEqual(["Papiertonne", "Training"]);
      }
    });

    test("an older version that read in full in between has the year read again", async () => {
      source = [single("spring", -100), single("soon", 5)];
      await sync();
      expect(days()).toEqual([-100, 5]);
      // It deletes what is older than the window, and records its read as it knows how to.
      tables.events = tables.events.filter((e) => e.title !== "Termin spring");
      calendar().last_full_sync_range_days = 60;
      calendar().last_full_sync_at = new Date(Date.now() + 1000).toISOString();
      oldestAnswered = 60;
      if (name === "CalDAV") {
        await sync();
        expect(calendar(), "a year the server did not answer is still due").toMatchObject({ history_from: null, history_reads_left: HISTORY_READ_TRIES - 1 });
      }
      oldestAnswered = Infinity;
      await sync();
      expect(days()).toEqual([-100, 5]);
      expect(calendar().history_reads_left).toBe(0);
      tables.events = tables.events.filter((e) => e.title !== "Termin spring");
      await sync();
      expect(days(), "once").toEqual([5]);
    });

    test("an event whose change was never sent, and one without an id there, stay", async () => {
      alreadyRead();
      stored("mine", -5, { google_event_id: null });
      if (name === "CalDAV") stored("changed", -5, { unsent_at: "2026-01-01T00:00:00Z", caldav_href: "/dav/cal/changed.ics" });
      const n = tables.events.length;
      await sync();
      expect(tables.events).toHaveLength(n);
    });

    test("two calendars do not touch each other's past", async () => {
      alreadyRead();
      stored("other", -10, { calendar_id: "another" });
      await sync();
      expect(tables.events).toHaveLength(1);
    });
  });
}

test("ICS: another address takes the old calendar's past along, a renewed link to the same one keeps it", async () => {
  const start = () => {
    tables = { calendars: [{ id: CAL, family_id: FAMILY, person_id: null, ics_url: `${FEED}/b.ics`, caldav_url: null, history_from: null, history_reads_left: null }], events: [], settings: [] };
    for (const d of [-500, -5]) tables.events.push({ id: `o${d}`, calendar_id: CAL, google_event_id: `ics:e${d}`, title: "Alt", unsent_at: null, start_at: at(d).toISOString(), end_at: at(d, 10).toISOString(), all_day: false });
  };
  const titles = () => tables.events.map((e) => e.google_event_id).sort();
  start();
  source = [single("new", 3)];
  await syncIcsCalendar(CAL, `${FEED}/b.ics`, null, null, []);
  expect(titles()).toEqual(["ics:new"]);
  start();
  source = [single("e-5", -5), single("new", 3)];
  await syncIcsCalendar(CAL, `${FEED}/b.ics`, null, null, []);
  expect(titles()).toEqual(["ics:e-5", "ics:e-500", "ics:new"]);
});

test("ICS: an empty answer from a new address does not decide whose past this is", async () => {
  const start = () => {
    tables = { calendars: [{ id: CAL, family_id: FAMILY, person_id: null, ics_url: `${FEED}/b.ics`, caldav_url: null, history_from: null, history_reads_left: null }], events: [], settings: [] };
    for (const d of [-500, -5, 5]) tables.events.push({ id: `o${d}`, calendar_id: CAL, google_event_id: `ics:e${d}`, title: "Alt", unsent_at: null, start_at: at(d).toISOString(), end_at: at(d, 10).toISOString(), all_day: false });
    source = [];
  };
  const sync = () => syncIcsCalendar(CAL, `${FEED}/b.ics`, null, null, []);
  const ids = () => tables.events.map((e) => e.google_event_id).sort();
  start();
  for (let i = 0; i <= HISTORY_READ_TRIES; i++) {
    expect(await sync()).toMatchObject({ success: true });
    expect(ids(), "what is ahead goes, what took place waits").toEqual(["ics:e-5", "ics:e-500"]);
    expect(calendar().history_from, "the year is still to be read").toBeNull();
  }
  // The same calendar: it shares an event, though it lists the oldest no more.
  source = [single("e-5", -5), single("e5", 5), single("e-100", -100)];
  await sync();
  expect(ids()).toEqual(["ics:e-100", "ics:e-5", "ics:e-500", "ics:e5"]);
  expect(calendar().history_from).not.toBeNull();
  // Read once, an empty answer means empty: inside the window everything goes.
  source = [];
  await sync();
  expect(ids()).toEqual(["ics:e-100", "ics:e-500"]);

  start();
  await sync();
  source = [single("new", 3)];
  await sync();
  expect(ids(), "another calendar").toEqual(["ics:new"]);
});

test("CalDAV: a server that does not manage a year still gives what is ahead, and is asked a few times only", async () => {
  tables = {
    calendars: [{ id: CAL, family_id: FAMILY, person_id: null, ics_url: null, caldav_url: `${base}/dav/cal/`, caldav_server_url: `${base}/dav/` }],
    events: [], settings: [], integration_secrets: [{ family_id: FAMILY, key: `caldav:${CAL}`, value: { username: "claude", password: "stub" } }],
  };
  source = [single("old", -100), single("soon", 5)];
  oldestAnswered = 60;
  for (let i = 1; i <= HISTORY_READ_TRIES; i++) {
    expect((await syncAllCaldavCalendars()).results[0]).toMatchObject({ success: true });
    expect(tables.events.map((e) => e.title)).toEqual(["Termin soon"]);
    expect(calendar().history_reads_left).toBe(HISTORY_READ_TRIES - i);
  }
  expect(calendar().history_from).toBe(new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10));
  oldestAnswered = Infinity;
  await syncAllCaldavCalendars();
  expect(tables.events, "not asked again").toHaveLength(1);
});
