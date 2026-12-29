import { test, expect } from "@playwright/test";
import { readStoredEvents } from "../src/lib/event-sync-write";
import { syncGoogleCalendarEvents, type GoogleCalendarReader } from "../src/lib/google-calendar-sync";

/**
 * A sync reads a calendar's stored events once and compares in memory. It used
 * to ask the database about each event on its own: a calendar with 1,000
 * events cost 1,000 requests every 15 minutes, with nothing to write.
 *
 * ICS and CalDAV are counted in calendar-failed-writes.spec.ts.
 */

type Row = Record<string, any>;

/** The events table, answering at most `cap` rows, and every request it got. */
function fakeDb(tables: Record<string, Row[]>, cap = 1000) {
  const requests: string[] = [];
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    let verb = "select", payload: Row = {}, limit = Infinity, sorted = false;
    const run = () => {
      requests.push(`${verb} ${table}`);
      const all = (tables[table] ??= []);
      if (verb === "insert") { all.push({ id: `new-${all.length}`, ...payload }); return { data: null, error: null }; }
      let hit = all.filter((r) => filters.every((f) => f(r)));
      if (verb === "update") hit.forEach((r) => Object.assign(r, payload));
      if (verb === "delete") tables[table] = all.filter((r) => !hit.includes(r));
      if (sorted) hit = [...hit].sort((a, b) => (a.id < b.id ? -1 : 1));
      return { data: hit.slice(0, Math.min(limit, cap)), error: null };
    };
    const chain: Row = {
      select: () => chain,
      insert: (p: Row) => { verb = "insert"; payload = p; return chain; },
      update: (p: Row) => { verb = "update"; payload = p; return chain; },
      delete: () => { verb = "delete"; return chain; },
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return chain; },
      gt: (c: string, v: string) => { filters.push((r) => r[c] > v); return chain; },
      gte: (c: string, v: string) => { filters.push((r) => r[c] >= v); return chain; },
      lte: (c: string, v: string) => { filters.push((r) => r[c] <= v); return chain; },
      in: (c: string, v: unknown[]) => { filters.push((r) => v.includes(r[c])); return chain; },
      is: (c: string, v: unknown) => { filters.push((r) => (r[c] ?? null) === v); return chain; },
      not: (c: string) => { filters.push((r) => r[c] != null); return chain; },
      order: () => { sorted = true; return chain; },
      limit: (n: number) => { limit = n; return chain; },
      maybeSingle: async () => { const { data } = run(); return { data: data?.[0] ?? null, error: null }; },
      then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
    };
    return chain;
  };
  return { db: { from }, requests, tables };
}

const row = (n: number, calendar = "c-1"): Row => ({
  id: `row-${String(n).padStart(5, "0")}`, calendar_id: calendar, google_event_id: `g-${n}`, title: `Termin ${n}`, description: null,
  location: null, start_at: "2026-12-20T10:00:00+00:00", end_at: "2026-12-20T11:00:00+00:00", all_day: false, starts_on: null,
  ends_on: null, person_id: null,
});
const event = (n: number, extra: Row = {}) => ({
  id: `g-${n}`, summary: `Termin ${n}`, start: { dateTime: "2026-12-20T10:00:00Z" }, end: { dateTime: "2026-12-20T11:00:00Z" }, ...extra,
});
const google = (items: Row[]): GoogleCalendarReader => ({
  events: { list: async () => ({ data: { items } }) },
  calendarList: { get: async () => ({ data: { summary: "Familie" } }) },
});
const sync = (db: unknown, items: Row[]) =>
  syncGoogleCalendarEvents({
    db, calendar: google(items), familyId: "f", enabledCalendars: ["a@g"], mappingRules: [], logTag: "spec",
    now: () => Date.parse("2026-12-15T00:00:00Z"), timeZone: "UTC",
  });
const household = (events: Row[]) =>
  fakeDb({ calendars: [{ id: "c-1", family_id: "f", google_calendar_id: "a@g", name: "Familie", person_id: null }], people: [], events });

test("an unchanged Google calendar costs the same few requests with 5 events and with 500", async () => {
  const count = async (n: number) => {
    const { db, requests } = household(Array.from({ length: n }, (_, i) => row(i)));
    expect(await sync(db, Array.from({ length: n }, (_, i) => event(i)))).toMatchObject({ unchanged: n, created: 0, updated: 0, deleted: 0, failed: [] });
    return requests.filter((r) => r.endsWith(" events"));
  };
  const few = await count(5);
  expect(few).toEqual(["select events", "select events"]);
  expect(await count(500)).toEqual(few);
});

test("only what differs is written", async () => {
  const { db, requests, tables } = household([row(1), row(2), row(3), row(4)]);
  const result = await sync(db, [event(1), event(2, { summary: "Umbenannt" }), { id: "g-3", status: "cancelled" }, event(5)]);
  expect(result).toMatchObject({ unchanged: 1, updated: 1, created: 1, deleted: 2 });
  expect(requests.filter((r) => r.endsWith(" events") && !r.startsWith("select")).sort())
    .toEqual(["delete events", "delete events", "insert events", "update events"]);
  expect(tables.events.map((e) => e.title).sort()).toEqual(["Termin 1", "Termin 5", "Umbenannt"]);
});

test("a calendar with more events than one answer holds is read to its end", async () => {
  const { db, requests } = fakeDb({ events: [...Array.from({ length: 2345 }, (_, i) => row(i)), row(9000, "other")].reverse() });
  const stored = await readStoredEvents(db, "c-1", [row(0)]);
  expect(stored.bySourceId.size).toBe(2345);
  expect(requests).toHaveLength(3);
});

test("a page that cannot be read is an error, not a shorter calendar", async () => {
  const broken = { from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: null, error: { message: "gone" } }) }) }) }) }) };
  await expect(readStoredEvents(broken, "c-1", [])).rejects.toThrow(/gone/);
});

test("an event without a title is shown, and one whose title was cleared stays", async () => {
  const { db, tables } = household([row(1)]);
  const untitled = { summary: undefined };
  expect(await sync(db, [event(1, untitled), event(2, untitled)])).toMatchObject({ created: 1, updated: 1, deleted: 0 });
  expect(tables.events.map((e) => [e.google_event_id, e.title])).toEqual([["g-1", "(untitled)"], ["g-2", "(untitled)"]]);
});
