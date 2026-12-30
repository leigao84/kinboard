import { test, expect } from "@playwright/test";
import { createAdminClient } from "../src/lib/db/server";
import { syncGoogleCalendarEvents } from "../src/lib/google-calendar-sync";
import { googleItem, withGoogleAccount } from "./helpers/google-account";
import { FAMILY, withTableDb } from "./helpers/table-db";
import {
  orphanedEventIds,
  prunableCalendars,
  type CalendarFetch,
} from "../src/lib/google-sync-prune";

/**
 * Deleting on Google deletes here too — and nothing else does.
 *
 * The sync only removed an event when Google returned a tombstone
 * (`status: "cancelled"`). That is what an *incremental* sync gives you; this
 * is a full list every time, and a full list mostly just omits what was
 * deleted. So upstream deletions accumulated. Measured on a live instance:
 * 435 events locally against 434 returned by the feed, the surplus deleted on
 * Google two days earlier and still on the board.
 *
 * The reconciliation that fixes it is the most destructive code in the sync,
 * so the tests below are mostly about when it must NOT fire. "The feed did
 * not mention it" and "we could not read the feed" look identical from here,
 * and only one of them means the event is gone.
 */

const cal = (over: Partial<CalendarFetch> = {}): CalendarFetch => ({
  calendarId: "cal-1",
  seen: new Set(["a", "b"]),
  complete: true,
  ...over,
});

test.describe("orphanedEventIds", () => {
  test("returns events the feed no longer contains", () => {
    const local = [
      { id: "e1", google_event_id: "a" },
      { id: "e2", google_event_id: "gone" },
      { id: "e3", google_event_id: "b" },
    ];
    expect(orphanedEventIds(local, new Set(["a", "b"]))).toEqual(["e2"]);
  });

  test("never touches an event the family created here", () => {
    // No google_event_id means Tiedenwerk owns it. Google has no say.
    const local = [
      { id: "own", google_event_id: null },
      { id: "e2", google_event_id: "gone" },
    ];
    expect(orphanedEventIds(local, new Set())).toEqual(["e2"]);
  });

  test("an unchanged calendar yields nothing to delete", () => {
    const local = [
      { id: "e1", google_event_id: "a" },
      { id: "e3", google_event_id: "b" },
    ];
    expect(orphanedEventIds(local, new Set(["a", "b"]))).toEqual([]);
  });

  test("a genuinely emptied calendar deletes all of its Google events", () => {
    const local = [
      { id: "e1", google_event_id: "a" },
      { id: "own", google_event_id: null },
    ];
    expect(orphanedEventIds(local, new Set())).toEqual(["e1"]);
  });
});

test.describe("prunableCalendars", () => {
  test("a calendar that could not be read completely is never pruned", () => {
    // The dangerous case: a failed or truncated read looks like every event
    // was deleted. Skipping it leaves stale rows for one cycle; acting on it
    // would delete a family's calendar.
    const partial = cal({ calendarId: "broken", seen: new Set(), complete: false });
    expect(prunableCalendars([partial])).toEqual([]);
  });

  test("one broken calendar does not stop the others being reconciled", () => {
    const ok = cal({ calendarId: "ok" });
    const broken = cal({ calendarId: "broken", complete: false });
    expect(prunableCalendars([ok, broken]).map((c) => c.calendarId)).toEqual(["ok"]);
  });
});

test.describe("a whole sync", () => {
  const db = withTableDb();
  const google = withGoogleAccount();
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const row = (id: string, google_event_id: string | null, days = 3) =>
    ({ id, calendar_id: "cal-1", google_event_id, title: id, start_at: inDays(days), end_at: inDays(days) });
  const left = () => db.rows("events").map((e) => e.google_event_id ?? e.id).sort();
  const sync = async () => {
    const { google: apis } = require("../src/lib/google-apis") as typeof import("../src/lib/google-apis");
    return syncGoogleCalendarEvents({
      db: createAdminClient(), calendar: apis.calendar({ version: "v3" }), familyId: FAMILY,
      enabledCalendars: ["g-1"], mappingRules: [], logTag: "spec", timeZone: "Europe/Berlin",
    });
  };
  test.beforeEach(() => {
    db.tables.calendars = [{ id: "cal-1", family_id: FAMILY, google_calendar_id: "g-1", name: "Familie" }];
    db.tables.events = [row("first", "page-1"), row("second", "page-2"), row("gone", "deleted-on-google"), row("ours", null)];
  });

  test("every page is read before anything is deleted", async () => {
    // Without the second page, what is on it would look deleted.
    google.pages["g-1"] = [[googleItem("page-1", "first")], [googleItem("page-2", "second")]];
    expect(await sync()).toMatchObject({ deleted: 1, failed: [] });
    expect(left()).toEqual(["ours", "page-1", "page-2"]);
  });

  test("a calendar that breaks off half-way deletes nothing", async () => {
    google.pages["g-1"] = [[googleItem("page-1", "first")], new Error("backend error")];
    const quiet = console.error;
    console.error = () => undefined;
    try {
      expect(await sync()).toMatchObject({ deleted: 0, failed: [{ id: "g-1" }] });
    } finally {
      console.error = quiet;
    }
    expect(left()).toEqual(["deleted-on-google", "ours", "page-1", "page-2"]);
  });

  test("an event outside the year either way was not asked for, so it stays", async () => {
    db.tables.events = [row("past", "long-ago", -400), row("future", "far-off", 400), row("gone", "deleted-on-google")];
    google.pages["g-1"] = [[]];
    expect(await sync()).toMatchObject({ deleted: 1 });
    expect(left()).toEqual(["far-off", "long-ago"]);
  });
});
