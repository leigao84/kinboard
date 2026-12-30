import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_PERIODS,
  cellKind,
  childPeriods,
  focusDay,
  packListFor,
  periodRows,
} from "../src/lib/timetable";
import { parseLessons, type Lesson } from "../src/lib/lesson";
import { DEFAULT_PACK_ITEMS } from "../src/lib/schedule-pack-items";
import { codeOnly } from "./source-helpers";

/**
 * The timetable's rules without a screen (src/lib/timetable.ts), and the
 * page and settings reading them rather than a copy of their own:
 *   - the pack list is for today until school is over, not always for the
 *     next school day;
 *   - rows go by clock time, not by period number, so a "0. Stunde" added
 *     later comes first;
 *   - an empty cell is a "Freistunde" only between lessons;
 *   - a child's own bell times apply when they have some, else the family's
 *     list, else the default.
 */

const L = (period: number, start: string, end: string, subject: string, room?: string): Lesson => ({
  period, start, end, subject, ...(room ? { room } : {}),
});

const tuesday = [
  L(1, "08:00", "08:45", "Deutsch"),
  L(2, "08:50", "09:35", "Sport"),
  L(3, "09:50", "10:35", "Musik"),
  L(5, "11:40", "12:25", "Mathe"),
];

test.describe("which day the page leads with", () => {
  test("07:30 on a school day is today's lessons and today's bag", () => {
    expect(focusDay({ now: "07:30", todayIsSchoolDay: true, todayLessons: tuesday })).toBe("today");
  });

  test("during the last lesson it is still today; after it, the next school day", () => {
    expect(focusDay({ now: "12:25", todayIsSchoolDay: true, todayLessons: tuesday })).toBe("today");
    expect(focusDay({ now: "12:26", todayIsSchoolDay: true, todayLessons: tuesday })).toBe("next");
  });

  test("Home's tomorrowFrom, once set, is the turn-over time for the page too", () => {
    const at = (now: string) => focusDay({ now, todayIsSchoolDay: true, todayLessons: tuesday, tomorrowFrom: "17:00" });
    expect(at("14:00")).toBe("today");
    expect(at("16:59")).toBe("today");
    expect(at("17:00")).toBe("next");
    // "off" is the default and means "after the last lesson".
    expect(focusDay({ now: "14:00", todayIsSchoolDay: true, todayLessons: tuesday, tomorrowFrom: "off" })).toBe("next");
  });

  test("no school today, or no lessons for this child today: the next school day", () => {
    expect(focusDay({ now: "07:30", todayIsSchoolDay: false, todayLessons: tuesday })).toBe("next");
    expect(focusDay({ now: "07:30", todayIsSchoolDay: true, todayLessons: [] })).toBe("next");
  });
});

test("the bag is the focus day's: each subject once, in the order of the day", () => {
  const day = [...tuesday, L(6, "12:30", "13:15", "Sport")];
  expect(packListFor(day, DEFAULT_PACK_ITEMS).map((p) => p.subject)).toEqual(["Sport", "Musik"]);
});

test("rows go by clock time, so a 0. Stunde added later comes first", () => {
  const early = L(9, "07:10", "07:55", "Chor");
  const week = [[early, ...tuesday], tuesday, [], [], []];
  const bells = [...DEFAULT_PERIODS, { num: 9, start: "07:10", end: "07:55" }];
  // 4 is nobody's lesson but rings between the first and the last: a free period, so a row.
  expect(periodRows(week, bells).map((r) => r.num)).toEqual([9, 1, 2, 3, 4, 5]);
  // A row's time is the child's bell time, not whichever day had the lesson first.
  const moved = periodRows([[L(2, "08:55", "09:40", "Sport")]], [{ num: 2, start: "08:55", end: "09:40" }]);
  expect(moved).toEqual([{ num: 2, start: "08:55", end: "09:40" }]);
  // Bell times before the first lesson and after the last are not rows.
  expect(periodRows([tuesday], DEFAULT_PERIODS).map((r) => r.num)).toEqual([1, 2, 3, 4, 5]);
});

test("a gap between lessons is a free period; before the first and after the last is nothing", () => {
  const friday = [L(1, "08:00", "08:45", "Kunst")];
  const rows = periodRows([tuesday, friday], DEFAULT_PERIODS);
  const row = (n: number) => rows.find((r) => r.num === n)!;
  expect(cellKind(tuesday, row(4))).toBe("free");
  expect(cellKind(tuesday, row(1))).toBe("lesson");
  // Friday has one lesson: everything after it is not a free period.
  expect(cellKind(friday, row(5))).toBe("none");
  expect(cellKind([], row(1))).toBe("none");
  // A late start is not a free period either.
  expect(cellKind([L(3, "09:50", "10:35", "Musik")], row(1))).toBe("none");
});

test("a lesson without a subject or a time is not a lesson; the rest are in clock order", () => {
  const raw = [
    { period: 2, start: "08:50", end: "09:35", subject: "Sport", room: " Halle " },
    { period: 1, start: "08:00", end: "08:45", subject: "" },
    { period: 9, start: "07:10", end: "07:55", subject: "Chor" },
    "junk",
    { period: 3, subject: "Musik" },
  ];
  expect(parseLessons(raw)).toEqual([L(9, "07:10", "07:55", "Chor"), L(2, "08:50", "09:35", "Sport", "Halle")]);
  expect(parseLessons(null)).toEqual([]);
});

test("a child follows their own bell times, else the family's, else the default", () => {
  const family = [{ num: 1, start: "07:55", end: "08:40" }];
  const own = [{ num: 1, start: "08:15", end: "09:00" }];
  expect(childPeriods({ schedule_periods: own }, family)).toEqual({ periods: own, own: true });
  expect(childPeriods({ schedule_periods: null }, family)).toEqual({ periods: family, own: false });
  expect(childPeriods({}, undefined)).toEqual({ periods: DEFAULT_PERIODS, own: false });
  // An own list that holds nothing usable is not a list: the family's applies.
  expect(childPeriods({ schedule_periods: [{ num: "x" }] }, family)).toEqual({ periods: family, own: false });
});

test("the page and settings read these rules, not copies of their own", () => {
  const page =
    codeOnly(readFileSync(join(__dirname, "../src/app/schedule/page.tsx"), "utf8")) +
    codeOnly(readFileSync(join(__dirname, "../src/components/schedule/timetable-views.tsx"), "utf8"));
  const settings = codeOnly(readFileSync(join(__dirname, "../src/app/settings/schedule/page.tsx"), "utf8"));
  for (const name of ["focusDay", "periodRows", "cellKind", "packListFor", "childPeriods"]) {
    expect(page, `the timetable page uses ${name}`).toContain(name);
  }
  expect(settings).toContain("childPeriods");
  // The rows went by number: `Array.from({ length: maxPeriods }` in two places.
  expect(page).not.toMatch(/length:\s*maxPeriods/);
  // "Wochenstunden" is gone (owner, 2026-12-08).
  expect(page).not.toContain("weeklyTitle");
  // One list of default bell times, in the library.
  expect(settings).not.toMatch(/const DEFAULT_PERIODS\b/);
});

test("Home colours a lesson by the family's subjects, not a table of its own", () => {
  const widget = codeOnly(readFileSync(join(__dirname, "../src/components/widgets/schedule-widget.tsx"), "utf8"));
  const box = codeOnly(readFileSync(join(__dirname, "../src/components/layouts/home-widgets/schedule.tsx"), "utf8"));
  // The built-in German name list (Mathe → blue, …) made Latein grey on Home.
  expect(widget).not.toContain("SUBJECT_CONFIG");
  expect(widget).toContain("useSubjectStyle()");
  expect(box).not.toMatch(/import[^;]*getSubjectColor[^;]*schedule-widget/);
  // A subject's own yellow as text on a white card is 1.6:1; only borders and icons take the plain colour.
  // White on a subject's own colour is as low as 1.6:1: what stands on it takes black or white by the colour.
  const views = codeOnly(readFileSync(join(__dirname, "../src/components/schedule/timetable-views.tsx"), "utf8"));
  const editor = codeOnly(readFileSync(join(__dirname, "../src/app/settings/schedule/page.tsx"), "utf8"));
  for (const source of [widget, box, views, editor]) {
    const badges = source.match(/<Badge\b[^<]*?backgroundColor:[^<]*?\}\}|className="[^"]*font-semibold[^"]*" style=\{\{ backgroundColor:[^<]*?\}\}/g) ?? [];
    expect(badges.length).toBeGreaterThan(0);
    for (const badge of badges) expect(badge).toContain("color: personOn(");
  }
  for (const source of [widget, box]) expect(source).not.toMatch(/borderColor: getSubjectColor\(slot\.subject\),\s*color: getSubjectColor/);
});
