import { expect, test } from "@playwright/test";
import { restorableScheduleChanges, restorableWeekA } from "../src/lib/backup/restore-schedule";
import { addDays } from "../src/lib/local-date";
import { nextSchoolDay } from "../src/lib/school-day-rule";
import { periodRows } from "../src/lib/timetable";
import {
  anchorFor,
  dayLessons,
  mondayOf,
  schoolWeekOf,
  storedSlots,
  takingPlace,
  type ScheduleChange,
} from "../src/lib/timetable-day";
import { timetabledChildren } from "../src/lib/timetabled-children";

/**
 * What a child has on one date (lib/timetable-day.ts, #911): the right one of
 * A and B weeks, with that day's own changes. Every screen and the server ask
 * here, so this is where the rule is held.
 */

const L = (period: number, start: string, end: string, subject: string, room?: string) => ({ period, start, end, subject, ...(room ? { room } : {}) });
const MATHS = L(1, "08:00", "08:45", "Mathe", "A12");
const GERMAN = L(2, "08:50", "09:35", "Deutsch");
const ART = L(1, "08:00", "08:45", "Kunst");

// 2027-01-11 is a Monday.
const MONDAY = "2027-01-11";
const mia = { id: "mia", is_child: true };
const ab = { ...mia, schedule_week_a: MONDAY };
const schedules = [{ person_id: "mia", day_of_week: 1, time_slots: [MATHS, GERMAN], time_slots_b: [ART] }];
const change = (more: Partial<ScheduleChange>): ScheduleChange => ({
  person_id: "mia", day: MONDAY, period: 1, start_time: "08:00", end_time: "08:45", cancelled: false, subject: null, room: null, note: null, ...more,
});
const on = (child: typeof mia & { schedule_week_a?: string | null }, day: string, ...changes: ScheduleChange[]) => dayLessons(child, day, { schedules, changes });
const subjects = (lessons: { subject: string }[]) => lessons.map((l) => l.subject);

test.describe("A and B weeks", () => {
  test("weeks take turns from the anchor, forwards and back, Monday to Sunday", () => {
    const child = { schedule_week_a: "2027-01-13" }; // a Wednesday
    expect(["2027-01-11", "2027-01-17", "2027-01-18", "2027-01-24", "2027-01-25", "2027-01-10", "2027-01-03"].map((d) => schoolWeekOf(child, d)))
      .toEqual(["A", "A", "B", "B", "A", "B", "A"]);
  });

  test("the turns go on over the clock change, over a year with 53 weeks and for years", () => {
    // 2026 has a week 53: counting by the calendar week's number would give two A weeks in a row.
    let day = "2026-12-21";
    const child = { schedule_week_a: day };
    for (let week = 0; week < 520; week++, day = addDays(day, 7)) {
      expect(schoolWeekOf(child, day), day).toBe(week % 2 === 0 ? "A" : "B");
    }
  });

  test("without an anchor, or with one that is no date, there is one timetable", () => {
    for (const schedule_week_a of [undefined, null, "", "soon"]) {
      expect(schoolWeekOf({ schedule_week_a }, MONDAY)).toBeNull();
      // The B week stays unread, whatever is stored in it.
      expect(subjects(on({ ...mia, schedule_week_a }, addDays(MONDAY, 7)))).toEqual(["Mathe", "Deutsch"]);
    }
  });

  test("a day has its week's lessons", () => {
    expect(subjects(on(ab, MONDAY))).toEqual(["Mathe", "Deutsch"]);
    expect(subjects(on(ab, addDays(MONDAY, 7)))).toEqual(["Kunst"]);
    expect(subjects(on(ab, addDays(MONDAY, 14)))).toEqual(["Mathe", "Deutsch"]);
  });

  test("a B week nobody entered is the A week; an emptied one is empty", () => {
    expect(storedSlots({ time_slots: [MATHS], time_slots_b: null }, "B")).toEqual([MATHS]);
    expect(storedSlots({ time_slots: [MATHS], time_slots_b: [] }, "B")).toEqual([]);
  });

  test("swapping makes this week the other one", () => {
    for (const day of ["2027-01-11", "2027-01-15", "2027-01-17"]) {
      for (const week of ["A", "B"] as const) expect(schoolWeekOf({ schedule_week_a: anchorFor(day, week) }, day)).toBe(week);
    }
    expect(mondayOf("2027-01-17")).toBe(MONDAY);
  });

  test("a child with lessons only in B weeks has a timetable, once they have B weeks", () => {
    const onlyB = [{ person_id: "mia", time_slots: [], time_slots_b: [ART] }];
    expect(timetabledChildren([ab], onlyB)).toHaveLength(1);
    expect(timetabledChildren([mia], onlyB)).toHaveLength(0);
  });
});

test.describe("one-day changes", () => {
  test("a cancelled first lesson stays in the day, marked, and school starts later", () => {
    const day = on(mia, MONDAY, change({ cancelled: true, note: "Lehrerin krank" }));
    expect(day.map((l) => [l.subject, l.change, l.note])).toEqual([["Mathe", "cancelled", "Lehrerin krank"], ["Deutsch", undefined, undefined]]);
    expect(takingPlace(day)[0].start).toBe("08:50");
  });

  test("another subject says what it stands in for; the room stays unless it says otherwise", () => {
    expect(on(mia, MONDAY, change({ subject: "Sport" }))[0]).toMatchObject({ subject: "Sport", room: "A12", change: "changed", insteadOf: "Mathe" });
    expect(on(mia, MONDAY, change({ room: "B3" }))[0]).toMatchObject({ subject: "Mathe", room: "B3", change: "changed" });
    expect(on(mia, MONDAY, change({ room: "B3" }))[0].insteadOf).toBeUndefined();
    expect(on(mia, MONDAY, change({ room: "" }))[0].room).toBeNull();
    expect(on(mia, MONDAY, change({ note: "Bitte Zirkel" }))[0]).toMatchObject({ subject: "Mathe", room: "A12", note: "Bitte Zirkel", change: "changed" });
  });

  test("an extra lesson takes its place by the clock, and has a row in the week", () => {
    const day = on(mia, MONDAY, change({ period: 9, start_time: "07:10", end_time: "07:55", subject: "Chor" }));
    expect(day.map((l) => [l.subject, l.change])).toEqual([["Chor", "added"], ["Mathe", undefined], ["Deutsch", undefined]]);
    expect(periodRows([day], []).map((r) => r.num)).toEqual([9, 1, 2]);
  });

  test("a change without a regular lesson and without a subject is nothing", () => {
    expect(subjects(on(mia, MONDAY, change({ period: 7, cancelled: true }), change({ period: 8, room: "B3" })))).toEqual(["Mathe", "Deutsch"]);
  });

  test("it is for that date and that child only", () => {
    const c = change({ cancelled: true });
    expect(on(mia, addDays(MONDAY, 7), c)).toEqual([MATHS, GERMAN]);
    expect(on(mia, MONDAY, { ...c, person_id: "ben" })).toEqual([MATHS, GERMAN]);
  });

  test("a day whose lessons are all cancelled is not the next school day", () => {
    const changes = [change({ cancelled: true }), change({ period: 2, cancelled: true })];
    const hasLessons = (_dow: number, day: string) => takingPlace(on(mia, day, ...changes)).length > 0;
    expect(nextSchoolDay("2027-01-08", [], { hasLessons })?.date).toBe("2027-01-18");
  });
});

test.describe("a backup's rows", () => {
  const row = { ...change({ cancelled: true }), id: "1" };
  const bad = (more: Record<string, unknown>) => ({ ...row, ...more });

  test("rows the database would refuse are left out, the rest is kept", () => {
    const kept = restorableScheduleChanges([
      bad({}),
      bad({ id: "2" }), // the same lesson again
      bad({ day: "2027-02-30" }), bad({ day: "9999-01-01" }), bad({ day: null }),
      bad({ period: 1.5 }), bad({ period: "2" }), bad({ start_time: "8 Uhr" }),
      bad({ period: 3, cancelled: false }), // says nothing
      bad({ period: 4, cancelled: "yes", subject: "x".repeat(500), room: 7, note: "n".repeat(900) }),
    ]);
    expect(kept.map((r) => r.period)).toEqual([1, 4]);
    expect(kept[1]).toMatchObject({ cancelled: false, room: null });
    expect([String(kept[1].subject).length, String(kept[1].note).length]).toEqual([200, 300]);
  });

  test("an A week that is no date is none", () => {
    expect(["2027-01-11", "2027-13-01", "12345-01-01", 5, undefined].map(restorableWeekA)).toEqual(["2027-01-11", null, null, null, null]);
  });
});
