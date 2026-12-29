import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import {
  FULL_READ_MAX_AGE_DAYS,
  caldavCtagUnchanged,
  fullReadIsRecent,
  icsConditionalEtag,
} from "../src/lib/calendar-full-read";
import { syncGoogleCalendarEvents, type GoogleCalendarReader } from "../src/lib/google-calendar-sync";
import { googleSyncOutcome } from "../src/lib/google-sync-status";
import { providerAlreadyDeleted } from "../src/lib/calendar-write-through";
import { codeOnly } from "./source-helpers";

/**
 * Calendar syncs that went quietly stale, or couldn't remove an event.
 *
 *  - An ICS feed that never changes answered 304 for ever. The sync meant to
 *    re-read it weekly regardless, but measured the week from last_synced_at,
 *    which the 304 branch itself refreshes — so it never did, and repeating
 *    events ran out at the far edge of the window it last parsed.
 *  - A CalDAV calendar nobody edits kept its CTag, and an unchanged CTag
 *    skipped the fetch with no age limit at all.
 *  - "Sync now" for Google ran its own, older copy of the scheduled sync:
 *    first page only, no removal of events deleted in Google, a cancelled
 *    event looked up without its calendar.
 *  - Deleting an event Google had already deleted answered 500, so the board
 *    kept its copy.
 */

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse("2026-12-04T08:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

test.describe("a change token is trusted only after a recent full read", () => {
  test("fresh, stale, missing and future full reads", () => {
    expect(fullReadIsRecent(iso(T0 - 1 * DAY), T0)).toBe(true);
    expect(fullReadIsRecent(iso(T0 - (FULL_READ_MAX_AGE_DAYS * DAY - 1)), T0)).toBe(true);
    expect(fullReadIsRecent(iso(T0 - FULL_READ_MAX_AGE_DAYS * DAY), T0)).toBe(false);
    expect(fullReadIsRecent(null, T0)).toBe(false);
    expect(fullReadIsRecent(undefined, T0)).toBe(false);
    expect(fullReadIsRecent("not a date", T0)).toBe(false);
    expect(fullReadIsRecent(iso(T0 + DAY), T0), "a full read dated in the future").toBe(false);
  });

  test("ICS: the stored ETag is sent only while the last full read is recent", () => {
    expect(icsConditionalEtag('"abc"', iso(T0 - DAY), T0)).toBe('"abc"');
    expect(icsConditionalEtag('"abc"', iso(T0 - 8 * DAY), T0)).toBeNull();
    expect(icsConditionalEtag('"abc"', null, T0), "a calendar from before the column existed").toBeNull();
    expect(icsConditionalEtag(null, iso(T0 - DAY), T0)).toBeNull();
  });

  test("CalDAV: an equal CTag skips the fetch only while the last full read is recent", () => {
    expect(caldavCtagUnchanged("c1", "c1", iso(T0 - DAY), T0)).toBe(true);
    expect(caldavCtagUnchanged("c1", "c1", iso(T0 - 8 * DAY), T0)).toBe(false);
    expect(caldavCtagUnchanged("c1", "c1", null, T0)).toBe(false);
    expect(caldavCtagUnchanged("c1", "c2", iso(T0 - DAY), T0)).toBe(false);
    expect(caldavCtagUnchanged(null, null, iso(T0 - DAY), T0), "a server with no CTag").toBe(false);
    expect(caldavCtagUnchanged("c1", null, iso(T0 - DAY), T0)).toBe(false);
  });

  test("a feed that never changes is re-read within a week, every week (30-minute cron, fake clock)", () => {
    // The sync's own bookkeeping, step by step: a full read writes both
    // timestamps, a 304 / unchanged CTag writes only last_synced_at.
    let lastFull: string | null = null;
    let lastSynced: string | null = null;
    const fullReads: number[] = [];
    for (let t = T0; t < T0 + 60 * DAY; t += 30 * 60 * 1000) {
      const etag = icsConditionalEtag('"same"', lastFull, t);
      const ctagSkip = caldavCtagUnchanged("same", "same", lastFull, t);
      expect(etag === null, "ICS and CalDAV disagree on when a full read is due").toBe(!ctagSkip);
      if (etag === null) {
        fullReads.push(t);
        lastFull = iso(t);
      }
      lastSynced = iso(t);
    }
    expect(lastSynced).not.toBeNull();
    // 60 days, one full read at the start and then one every seven days.
    expect(fullReads.length).toBe(9);
    for (let i = 1; i < fullReads.length; i++) {
      expect(fullReads[i] - fullReads[i - 1]).toBeLessThanOrEqual(FULL_READ_MAX_AGE_DAYS * DAY);
    }
  });

  // That only a full read records itself as one is checked by running both
  // syncs, in calendar-failed-writes.spec.ts.
});

// ---------------------------------------------------------------------------
// Google: one sync for the cron and the button
// ---------------------------------------------------------------------------

type Row = Record<string, any>;

/** Enough of the service-role client for the Google sync's reads and writes. */
function fakeDb(tables: Record<string, Row[]>, opts: { failInsertOf?: string; failVerb?: string; failSelectOf?: string } = {}) {
  let seq = 0;
  return {
    tables,
    opts,
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      let verb: "select" | "insert" | "update" | "delete" = "select";
      let payload: Row | undefined;
      let one: "single" | "maybe" | null = null;
      let limit: number | null = null;
      const run = () => {
        const rows = (tables[table] ??= []);
        if (verb === "insert") {
          if (opts.failInsertOf && payload?.google_event_id === opts.failInsertOf) {
            return { data: null, error: { code: "23502", message: "not-null violation" } };
          }
          const row = { id: `${table}-${++seq}`, created_at: iso(T0 + seq), ...payload };
          rows.push(row);
          return { data: one ? { ...row } : [{ ...row }], error: null };
        }
        if ((table === "events" && opts.failVerb === verb) || (verb === "select" && opts.failSelectOf === table)) {
          return { data: null, error: { code: "PGRST000", message: "database unavailable" } };
        }
        let hit = rows.filter((r) => filters.every((f) => f(r)));
        if (verb === "update") hit.forEach((r) => Object.assign(r, payload));
        if (verb === "delete") tables[table] = rows.filter((r) => !hit.includes(r));
        if (limit !== null) hit = hit.slice(0, limit);
        const data = hit.map((r) => ({ ...r }));
        if (one === "maybe") {
          return data.length > 1 ? { data: null, error: { message: "multiple rows" } } : { data: data[0] ?? null, error: null };
        }
        if (one === "single") return data.length === 1 ? { data: data[0], error: null } : { data: null, error: { message: "not one row" } };
        return { data, error: null };
      };
      const chain: any = {
        select() { return chain; },
        insert(p: Row) { verb = "insert"; payload = p; return chain; },
        update(p: Row) { verb = "update"; payload = p; return chain; },
        delete() { verb = "delete"; return chain; },
        eq(c: string, v: unknown) { filters.push((r) => (r[c] ?? null) === v); return chain; },
        is(c: string, v: unknown) { filters.push((r) => (r[c] ?? null) === v); return chain; },
        in(c: string, v: unknown[]) { filters.push((r) => v.includes(r[c])); return chain; },
        not(c: string, _op: string, _v: null) { filters.push((r) => (r[c] ?? null) !== null); return chain; },
        gte(c: string, v: string) { filters.push((r) => String(r[c]) >= v); return chain; },
        lte(c: string, v: string) { filters.push((r) => String(r[c]) <= v); return chain; },
        order() { return chain; },
        limit(n: number) { limit = n; return chain; },
        single() { one = "single"; return Promise.resolve(run()); },
        maybeSingle() { one = "maybe"; return Promise.resolve(run()); },
        then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) { return Promise.resolve(run()).then(res, rej); },
      };
      return chain;
    },
  };
}

const OURS = "fam-ours";
const SHARED = "shared@group.calendar.google.com";

const timed = (id: string, day: string, extra: Row = {}) => ({
  id,
  summary: `Event ${id}`,
  start: { dateTime: `${day}T10:00:00Z` },
  end: { dateTime: `${day}T11:00:00Z` },
  ...extra,
});

/** A Google calendar served in pages of `pageSize`, the way events.list pages. */
function fakeGoogle(items: Row[], pageSize: number) {
  const listCalls: Array<string | undefined> = [];
  const reader: GoogleCalendarReader = {
    events: {
      async list(params) {
        listCalls.push(params.pageToken ?? undefined);
        const from = params.pageToken ? Number(params.pageToken) : 0;
        const page = items.slice(from, from + pageSize);
        const next = from + pageSize < items.length ? String(from + pageSize) : undefined;
        return { data: { items: page as any, nextPageToken: next } };
      },
    },
    calendarList: {
      async get() {
        return { data: { summary: "Familie", backgroundColor: "#123456" } };
      },
    },
  };
  return { reader, listCalls };
}

function household() {
  return fakeDb({
    calendars: [
      { id: "cal-ours", family_id: OURS, google_calendar_id: SHARED, person_id: null },
      // Another family subscribed to the very same Google calendar.
      { id: "cal-theirs", family_id: "fam-theirs", google_calendar_id: SHARED, person_id: null },
    ],
    people: [],
    events: [
      { id: "ours-deleted-on-phone", calendar_id: "cal-ours", google_event_id: "g-gone", title: "Zahnarzt", start_at: "2026-12-10T10:00:00.000Z", end_at: "2026-12-10T11:00:00.000Z", all_day: false, person_id: null, description: null, location: null },
      // The neighbour's copy comes first, so an unscoped lookup finds it.
      { id: "theirs-cancelled", calendar_id: "cal-theirs", google_event_id: "g-cancelled", title: "Probe", start_at: "2026-12-11T10:00:00.000Z", end_at: "2026-12-11T11:00:00.000Z", all_day: false, person_id: null, description: null, location: null },
      { id: "ours-cancelled", calendar_id: "cal-ours", google_event_id: "g-cancelled", title: "Probe", start_at: "2026-12-11T10:00:00.000Z", end_at: "2026-12-11T11:00:00.000Z", all_day: false, person_id: null, description: null, location: null },
      { id: "ours-local-only", calendar_id: "cal-ours", google_event_id: null, title: "Made here", start_at: "2026-12-12T10:00:00.000Z", end_at: "2026-12-12T11:00:00.000Z", all_day: false, person_id: null, description: null, location: null },
    ],
  });
}

test.describe("the Google sync both routes run", () => {
  test("reads every page, removes Google's deletions, and keeps the other family's row", async () => {
    const db = household();
    // 2501 live events (one more than a page), plus a tombstone.
    const items: Row[] = Array.from({ length: 2501 }, (_, i) => timed(`g-${i}`, "2026-12-20"));
    items.push({ id: "g-cancelled", status: "cancelled" });
    const { reader, listCalls } = fakeGoogle(items, 2500);

    const result = await syncGoogleCalendarEvents({
      db,
      calendar: reader,
      familyId: OURS,
      enabledCalendars: [SHARED],
      mappingRules: [],
      logTag: "spec",
      now: () => T0,
    });

    expect(listCalls, "the second page was never requested").toEqual([undefined, "2500"]);
    expect(result.created).toBe(2501);
    expect(result.synced).toBe(2501);
    // The tombstone (ours only) and the event deleted on a phone that Google no longer lists.
    expect(result.deleted).toBe(2);

    const ids = db.tables.events.map((e) => e.id);
    expect(ids).not.toContain("ours-deleted-on-phone");
    expect(ids).not.toContain("ours-cancelled");
    expect(ids, "a cancelled event deleted the other family's row").toContain("theirs-cancelled");
    expect(ids, "an event made here, never sent to Google, was pruned").toContain("ours-local-only");
    expect(db.tables.events.filter((e) => e.calendar_id === "cal-ours" && e.google_event_id?.startsWith("g-")).length).toBe(2501);
  });

  test("a failed insert is not counted as created", async () => {
    const db = fakeDb({ calendars: [{ id: "cal-ours", family_id: OURS, google_calendar_id: SHARED, person_id: null }], people: [], events: [] }, { failInsertOf: "g-bad" });
    const { reader } = fakeGoogle([timed("g-ok", "2026-12-20"), timed("g-bad", "2026-12-21")], 2500);
    const result = await syncGoogleCalendarEvents({
      db, calendar: reader, familyId: OURS, enabledCalendars: [SHARED], mappingRules: [], logTag: "spec", now: () => T0,
    });
    expect(result.created).toBe(1);
    expect(db.tables.events.map((e) => e.google_event_id)).toEqual(["g-ok"]);
    // Named as incomplete, but read: one event the database never takes must
    // not read as "Google could not be reached" for the whole calendar.
    expect(result.failed).toEqual([{ id: SHARED, name: "Familie", reason: "1 event(s) could not be saved", partial: true }]);
    expect(googleSyncOutcome(result, [SHARED], iso(T0))).toMatchObject({ last_sync: iso(T0), failed_calendars: [{ name: "Familie" }] });
  });

  for (const verb of ["update", "delete"] as const) {
    test(`a failed ${verb} is not counted, and its calendar is named`, async () => {
      const db = household();
      Object.assign(db.opts, { failVerb: verb });
      // "Zahnarzt" is renamed for the update, and gone from Google for the delete.
      const { reader } = fakeGoogle(verb === "update" ? [timed("g-gone", "2026-12-20"), timed("g-cancelled", "2026-12-20")] : [], 2500);
      const result = await syncGoogleCalendarEvents({
        db, calendar: reader, familyId: OURS, enabledCalendars: [SHARED], mappingRules: [], logTag: "spec", now: () => T0,
      });
      expect(result).toMatchObject({ updated: 0, deleted: 0, failed: [{ id: SHARED, partial: true }] });
    });
  }

  test("a calendar list that cannot be read adds no calendar twice", async () => {
    const db = household();
    Object.assign(db.opts, { failSelectOf: "calendars" });
    const { reader } = fakeGoogle([timed("g-1", "2026-12-20")], 2500);
    await expect(syncGoogleCalendarEvents({
      db, calendar: reader, familyId: OURS, enabledCalendars: [SHARED], mappingRules: [], logTag: "spec", now: () => T0, timeZone: "UTC",
    })).rejects.toThrow(/Could not read the calendars/);
    expect(db.tables.calendars).toHaveLength(2);
  });

  test("a calendar whose read fails is never pruned", async () => {
    const db = household();
    const reader: GoogleCalendarReader = {
      events: { list: async () => { throw new Error("socket hang up"); } },
      calendarList: { get: async () => ({ data: {} }) },
    };
    const result = await syncGoogleCalendarEvents({
      db, calendar: reader, familyId: OURS, enabledCalendars: [SHARED], mappingRules: [], logTag: "spec", now: () => T0,
    });
    expect(result.deleted).toBe(0);
    expect(db.tables.events).toHaveLength(4);
  });

  test("the cron and the button both call it, and neither keeps its own copy", () => {
    for (const f of ["src/app/api/cron/google-sync/route.ts", "src/app/api/google/sync/route.ts"]) {
      const src = codeOnly(readFileSync(f, "utf8"));
      expect(src, f).toContain("await syncGoogleCalendarEvents({");
      expect(src, `${f} lists Google events itself again`).not.toContain("events.list(");
      expect(src, `${f} writes events itself again`).not.toMatch(/from\("events"\)/);
    }
  });
});

test.describe("deleting an event Google already deleted", () => {
  test("404 and 410 count as done, other failures do not", () => {
    // googleapis (gaxios) errors carry the status on response.status and code.
    expect(providerAlreadyDeleted({ response: { status: 410 }, code: 410 })).toBe(true);
    expect(providerAlreadyDeleted({ code: "404" })).toBe(true);
    expect(providerAlreadyDeleted({ response: { status: 500 } })).toBe(false);
    expect(providerAlreadyDeleted({ response: { status: 403 } })).toBe(false);
    expect(providerAlreadyDeleted(new Error("socket hang up"))).toBe(false);
    expect(providerAlreadyDeleted(null)).toBe(false);
  });

  test("the DELETE route answers success for them before it answers 500", () => {
    const src = codeOnly(readFileSync("src/app/api/google/events/route.ts", "utf8"));
    const del = src.slice(src.indexOf("export async function DELETE"));
    const handled = del.indexOf("if (providerAlreadyDeleted(err))");
    const fail = del.indexOf("status: 500");
    expect(handled, "the DELETE handler does not treat 404/410 as done").toBeGreaterThan(0);
    expect(handled).toBeLessThan(fail);
  });
});
