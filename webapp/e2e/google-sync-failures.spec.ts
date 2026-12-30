import { test, expect } from "@playwright/test";
import { POST as scheduledSync } from "../src/app/api/cron/google-sync/route";
import { POST as syncNow } from "../src/app/api/google/sync/route";
import { connectGoogle, withGoogleAccount } from "./helpers/google-account";
import { FAMILY as OURS, routeRequest, withTableDb } from "./helpers/table-db";
import { syncGoogleCalendarEvents, type GoogleCalendarReader } from "../src/lib/google-calendar-sync";
import { googleSyncOutcome, saveGoogleSyncStatus, withoutUntickedFailures } from "../src/lib/google-sync-status";
import { createGoogleEvent, googleEventFromRow, linkGoogleEvent, type GoogleEventsWriter } from "../src/lib/google-event-create";

/**
 * A Google calendar that could not be read was only logged. With access to
 * every calendar gone, the sync still stored a fresh "last sync", no error,
 * and "Sync now" answered "completed successfully", while the events on the
 * wall got older.
 */

const FAMILY = "family-1";
type Row = Record<string, any>;

/** Enough of the database client for the sync and the settings write, with the events table's unique index. */
function fakeDb(tables: Record<string, Row[]>) {
  let inserted = 0;
  const taken = (table: string, row: Row) =>
    table === "events" && row.google_event_id != null &&
    tables.events.some((r) => r !== row && r.calendar_id === row.calendar_id && r.google_event_id === row.google_event_id);
  const duplicate = Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" });
  const db = {
    from(table: string) {
      const rows = (tables[table] ??= []);
      const filters: Array<(r: Row) => boolean> = [];
      let verb = "select";
      let patch: Row = {};
      const run = () => {
        if (verb === "insert") {
          const row = { id: `new-${++inserted}`, ...patch };
          if (taken(table, row)) throw duplicate;
          rows.push(row);
          return [row];
        }
        const hit = rows.filter((r) => filters.every((f) => f(r)));
        if (verb === "update") {
          for (const r of hit) if (taken(table, Object.assign({ ...r }, patch)) && r.google_event_id !== patch.google_event_id) throw duplicate;
          for (const r of hit) Object.assign(r, patch);
        }
        if (verb === "delete") tables[table] = rows.filter((r) => !hit.includes(r));
        return hit;
      };
      const answer = (pick: (rows: Row[]) => unknown) => {
        try {
          return { data: pick(run()), error: null };
        } catch (error) {
          return { data: null, error };
        }
      };
      const chain: Row = {
        select: () => chain, order: () => chain, limit: () => chain, gte: () => chain, lte: () => chain,
        is: (c: string, v: unknown) => { filters.push((r) => (r[c] ?? null) === v); return chain; },
        neq: (c: string, v: unknown) => { filters.push((r) => r[c] !== v); return chain; },
        not: (c: string) => { filters.push((r) => r[c] != null); return chain; },
        eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return chain; },
        in: (c: string, v: unknown[]) => { filters.push((r) => v.includes(r[c])); return chain; },
        insert: (p: Row) => { verb = "insert"; patch = p; return chain; },
        update: (p: Row) => { verb = "update"; patch = p; return chain; },
        delete: () => { verb = "delete"; return chain; },
        maybeSingle: async () => answer((r) => r[0] ?? null),
        single: async () => answer((r) => r[0] ?? null),
        then: (ok: (v: unknown) => unknown) => Promise.resolve(answer((r) => r)).then(ok),
      };
      return chain;
    },
  };
  return { db, tables };
}

const household = () => fakeDb({
  calendars: [
    { id: "c-1", family_id: FAMILY, google_calendar_id: "school@g", name: "Schule", person_id: null },
    { id: "c-2", family_id: FAMILY, google_calendar_id: "club@g", name: "Verein", person_id: null },
  ],
  events: [{ id: "e-1", calendar_id: "c-1", google_event_id: "g-1", title: "Elternabend", start_at: "2026-12-10T18:00:00.000Z" }],
  people: [],
});

const google = (broken: Record<string, string>): GoogleCalendarReader => ({
  events: {
    list: async ({ calendarId }) => {
      if (broken[calendarId!]) throw new Error(broken[calendarId!]);
      return { data: { items: [{ id: "g-9", summary: "Training", start: { dateTime: "2026-12-11T16:00:00Z" }, end: { dateTime: "2026-12-11T17:00:00Z" } }] } };
    },
  },
  calendarList: { get: async ({ calendarId }) => ({ data: { summary: calendarId === "club@g" ? "Verein" : "Schule" } }) },
});

const TICKED = ["school@g", "club@g"];
const sync = (db: unknown, broken: Record<string, string>) =>
  syncGoogleCalendarEvents({
    db, calendar: google(broken), familyId: FAMILY, enabledCalendars: TICKED, mappingRules: [], logTag: "spec",
    now: () => Date.parse("2026-12-01T00:00:00Z"), timeZone: "Europe/Berlin",
  });
const NOW = "2026-12-01T00:00:00.000Z";

test.describe("a calendar Google does not hand over is reported", () => {
  test("all of them: named, the last sync does not move, the old events stay", async () => {
    const { db, tables } = household();
    const result = await sync(db, { "school@g": "403 forbidden", "club@g": "403 forbidden" });
    expect(result.failed.map((f) => f.name)).toEqual(["Schule", "Verein"]);
    expect(tables.events.map((e) => e.id)).toEqual(["e-1"]);
    const status = googleSyncOutcome(result, TICKED, NOW);
    expect(status).not.toHaveProperty("last_sync");
    expect(status).not.toHaveProperty("needs_reauth");
    expect(status.failed_calendars?.map((f) => f.name)).toEqual(["Schule", "Verein"]);
    expect(status.auto_sync_error).toContain("\"Schule\" (403 forbidden)");
  });

  test("one of them: the other is synced, and the failure is still said", async () => {
    const { db, tables } = household();
    const result = await sync(db, { "school@g": "Not Found" });
    expect(result).toMatchObject({ created: 1, deleted: 0, failed: [{ id: "school@g", name: "Schule", reason: "Not Found" }] });
    expect(tables.events.map((e) => e.title)).toEqual(["Elternabend", "Training"]);
    expect(googleSyncOutcome(result, TICKED, NOW)).toMatchObject({ last_sync: NOW, failed_calendars: [{ id: "school@g", name: "Schule" }] });
  });

  test("none: every trace of an earlier failure goes", async () => {
    const result = await sync(household().db, {});
    expect(googleSyncOutcome(result, TICKED, NOW)).toEqual({ last_sync: NOW, needs_reauth: false, failed_calendars: [], auto_sync_error: null });
  });

  test("a withdrawn permission asks for a reconnect", async () => {
    const result = await sync(household().db, { "school@g": "invalid_grant", "club@g": "invalid_grant" });
    expect(googleSyncOutcome(result, TICKED, NOW)).toMatchObject({ needs_reauth: true });
  });

  test.describe("both ways to sync store the outcome", () => {
    const tables = withTableDb();
    const account = withGoogleAccount();
    const secret = process.env.CRON_SECRET;
    test.afterEach(() => {
      if (secret === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = secret;
    });
    for (const [name, run] of [
      ["Sync now", () => syncNow(routeRequest("POST", "/api/google/sync", { family_id: OURS }))],
      ["the scheduled sync", () => {
        process.env.CRON_SECRET = "spec-cron-secret";
        const request = routeRequest("POST", "/api/cron/google-sync", {}, { anonymous: true });
        request.headers.set("authorization", "Bearer spec-cron-secret");
        return scheduledSync(request);
      }],
    ] as const) {
      test(name, async () => {
        connectGoogle(tables, TICKED);
        account.pages["school@g"] = [new Error("Not Found")];
        const quiet = [console.error, console.log];
        console.error = console.log = () => undefined;
        try {
          expect((await run()).status).toBe(200);
        } finally {
          [console.error, console.log] = quiet;
        }
        expect(tables.setting("google_calendar")).toMatchObject({
          enabled_calendars: TICKED,
          failed_calendars: [{ id: "school@g" }],
          auto_sync_error: expect.stringContaining("Not Found"),
          last_sync: expect.any(String),
        });
      });
    }
  });
});

test("the status is written over the setting as it is now, not as it was when the sync began", async () => {
  const { db, tables } = fakeDb({
    settings: [{ family_id: FAMILY, key: "google_calendar", value: { enabled_calendars: ["a", "ticked-meanwhile"], expiry_date: 2, auto_sync: true } }],
  });
  await saveGoogleSyncStatus(db, FAMILY, { last_sync: NOW, auto_sync_error: null });
  expect(tables.settings[0].value).toEqual({
    enabled_calendars: ["a", "ticked-meanwhile"], expiry_date: 2, auto_sync: true, last_sync: NOW, auto_sync_error: null,
  });
  // Disconnected while it ran: nothing comes back.
  tables.settings.length = 0;
  await saveGoogleSyncStatus(db, FAMILY, { last_sync: NOW });
  expect(tables.settings).toEqual([]);
});

test.describe("an event whose first push failed is created on Google once", () => {
  const ROW_ID = "0B9D3C1E-7A52-4F0E-9C1D-2F6A8B4E5D70";
  const EVENT_ID = "0b9d3c1e7a524f0e9c1d2f6a8b4e5d70";
  const event = googleEventFromRow({
    title: "Zahnarzt", description: null, location: "Praxis", person_id: "p-1", all_day: true,
    start_at: "2026-12-09T23:00:00Z", end_at: "2026-12-10T22:59:59Z", starts_on: "2026-12-10", ends_on: "2026-12-10",
  }, "Europe/Berlin");

  /** Google's side: ids are unique, a second insert of one is refused. */
  function fakeGoogle() {
    const stored = new Map<string, Row>();
    let loseAnswer = false;
    const events: GoogleEventsWriter = {
      async insert({ requestBody }) {
        const id = requestBody.id ?? `made-by-google-${stored.size}`;
        if (stored.has(id)) throw Object.assign(new Error("The requested identifier already exists."), { code: 409 });
        stored.set(id, { ...requestBody, id });
        if (loseAnswer) throw new Error("socket hang up");
        return { data: { id } };
      },
      async patch({ eventId, requestBody }) { Object.assign(stored.get(eventId)!, requestBody); },
    };
    return { events, stored, loseNextAnswer: (v: boolean) => { loseAnswer = v; } };
  }

  test("the whole event is sent, with Google's exclusive end", async () => {
    const g = fakeGoogle();
    expect(await createGoogleEvent(g.events, "cal", ROW_ID, event)).toBe(EVENT_ID);
    expect(g.stored.get(EVENT_ID)).toEqual({
      id: EVENT_ID, summary: "Zahnarzt", description: undefined, location: "Praxis",
      start: { date: "2026-12-10" }, end: { date: "2026-12-11" }, extendedProperties: { private: { person_id: "p-1" } },
    });
  });

  test("a create whose answer was lost does not become two events", async () => {
    const g = fakeGoogle();
    g.loseNextAnswer(true);
    await expect(createGoogleEvent(g.events, "cal", ROW_ID, event)).rejects.toThrow("socket hang up");
    g.loseNextAnswer(false);
    expect(await createGoogleEvent(g.events, "cal", ROW_ID, { ...event, summary: "Zahnarzt 9 Uhr" })).toBe(EVENT_ID);
    expect([...g.stored.values()].map((e) => e.summary)).toEqual(["Zahnarzt 9 Uhr"]);
  });

  test("any other refusal is an error", async () => {
    const refusing: GoogleEventsWriter = {
      insert: async () => { throw Object.assign(new Error("forbidden"), { code: 403 }); },
      patch: async () => { throw new Error("not reached"); },
    };
    await expect(createGoogleEvent(refusing, "cal", ROW_ID, event)).rejects.toThrow("forbidden");
  });

  test.describe("and stays one row here", () => {
    const CAL = "c-1";
    const rowsAfterLostAnswer = async () => {
      const g = fakeGoogle();
      const { db, tables } = household();
      tables.events = [{
        id: ROW_ID.toLowerCase(), calendar_id: CAL, google_event_id: null, title: "Zahnarzt", description: null, location: "Praxis",
        start_at: "2026-12-10T08:00:00.000Z", end_at: "2026-12-10T09:00:00.000Z", all_day: false, person_id: null,
      }];
      const row = tables.events[0];
      const send = () => createGoogleEvent(g.events, "school@g", row.id, googleEventFromRow(row as never, "Europe/Berlin"));
      g.loseNextAnswer(true);
      await expect(send()).rejects.toThrow("socket hang up");
      g.loseNextAnswer(false);
      const reader: GoogleCalendarReader = {
        events: { list: async () => ({ data: { items: [...g.stored.values()] } }) },
        calendarList: { get: async () => ({ data: { summary: "Schule" } }) },
      };
      const syncIt = () => syncGoogleCalendarEvents({
        db, calendar: reader, familyId: FAMILY, enabledCalendars: ["school@g"], mappingRules: [], logTag: "spec",
        now: () => Date.parse("2026-12-01T00:00:00Z"), timeZone: "Europe/Berlin",
      });
      return { g, db, tables, row, send, syncIt };
    };

    test("a sync after the lost answer links the row instead of adding a second one", async () => {
      const { g, db, tables, row, send, syncIt } = await rowsAfterLostAnswer();
      expect(await syncIt()).toMatchObject({ created: 0, updated: 1, deleted: 0 });
      expect(tables.events).toHaveLength(1);
      expect(tables.events[0]).toMatchObject({ id: ROW_ID.toLowerCase(), google_event_id: EVENT_ID });
      // An edit that still saw the row without its link.
      row.title = "Zahnarzt 9 Uhr";
      await linkGoogleEvent(db, { id: row.id, calendar_id: CAL }, (await send())!);
      expect(await syncIt()).toMatchObject({ created: 0, updated: 0, unchanged: 1, deleted: 0 });
      expect(tables.events.map((e) => e.title)).toEqual(["Zahnarzt 9 Uhr"]);
      expect(g.stored.size).toBe(1);
    });

    test("a copy a sync already made goes when the row is linked", async () => {
      const { db, tables, row } = await rowsAfterLostAnswer();
      tables.events.push(
        { ...row, id: "copy", google_event_id: EVENT_ID },
        { ...row, id: "elsewhere", calendar_id: "c-2", google_event_id: EVENT_ID },
      );
      await linkGoogleEvent(db, { id: row.id, calendar_id: CAL }, EVENT_ID);
      expect(tables.events.map((e) => [e.id, e.google_event_id])).toEqual([[row.id, EVENT_ID], ["elsewhere", EVENT_ID]]);
    });

    test("a row in another calendar is not taken over", async () => {
      const { tables, row, syncIt } = await rowsAfterLostAnswer();
      row.calendar_id = "c-2";
      expect(await syncIt()).toMatchObject({ created: 1, updated: 0 });
      expect(row).toMatchObject({ calendar_id: "c-2", google_event_id: null });
      expect(tables.events).toHaveLength(2);
    });
  });
});

test.describe("a failure goes with the calendar it is about", () => {
  const school = { id: "school@g", name: "Schule", reason: "Not Found" };
  const club = { id: "club@g", name: "Verein", reason: "Not Found" };
  const both = { enabled_calendars: TICKED, failed_calendars: [school, club], auto_sync_error: "x", needs_reauth: true };

  test("one unticked: the other is still named", () => {
    expect(withoutUntickedFailures({ ...both, enabled_calendars: ["club@g"] })).toEqual({
      enabled_calendars: ["club@g"], failed_calendars: [club], auto_sync_error: "Could not sync \"Verein\" (Not Found)", needs_reauth: true,
    });
  });

  test("an error about no calendar stays while one is ticked", () => {
    const token = { enabled_calendars: ["club@g"], failed_calendars: [], auto_sync_error: "Token refresh failed" };
    expect(withoutUntickedFailures(token)).toEqual(token);
    expect(withoutUntickedFailures({ ...token, enabled_calendars: [] })).toMatchObject({ auto_sync_error: null });
  });

  test("a sync that ends after the untick does not bring it back", async () => {
    const { db, tables } = fakeDb({ settings: [{ family_id: FAMILY, key: "google_calendar", value: { enabled_calendars: ["club@g"] } }] });
    await saveGoogleSyncStatus(db, FAMILY, googleSyncOutcome({ failed: [school] }, TICKED, NOW));
    expect(tables.settings[0].value).toMatchObject({ last_sync: NOW, failed_calendars: [], auto_sync_error: null });
  });
});
