import { expect, test } from "@playwright/test";
import {
  clashOf,
  moveTo,
  onFamilyClock,
  resizeTo,
  shiftDays,
  spanMinutes,
  stepMinutes,
  timesAfterDrag,
  type Span,
} from "../src/lib/calendar-drag";
import { whyItStays, withPending } from "../src/lib/calendar-moves";
import type { CalendarEvent } from "../src/lib/calendar-event";
import { fromFamilyWall, toFamilyWall } from "../src/lib/family-wall-time";

/** The arithmetic of moving an event by hand (lib/calendar-drag.ts); the gestures are in calendar-drag-ui.spec.ts. */
const d = (day: number, h = 0, m = 0) => new Date(2027, 2, day, h, m);
const span = (h1: number, m1: number, h2: number, m2: number, day = 16): Span => ({ start: d(day, h1, m1), end: d(day, h2, m2) });
const read = ({ start, end }: Span) =>
  [start, end].map((x) => `${x.getDate()} ${String(x.getHours()).padStart(2, "0")}:${String(x.getMinutes()).padStart(2, "0")}`).join(" - ");
const berlin = { toWall: (i: Date) => toFamilyWall(i, "Europe/Berlin"), fromWall: (w: Date) => fromFamilyWall(w, "Europe/Berlin") };

test("moves by quarter hours and keeps its length and its day's bounds", () => {
  const dentist = span(14, 0, 15, 0);
  expect(read(moveTo(dentist, d(18), 97))).toBe("18 15:30 - 18 16:30");
  expect(read(moveTo(dentist, d(16), 7))).toBe("16 14:00 - 16 15:00");
  // Off the quarter hour: it stays there while only the day changes, and goes to the quarter once moved.
  const odd = span(14, 5, 14, 50);
  expect(read(moveTo(odd, d(17), 3))).toBe("17 14:05 - 17 14:50");
  expect(read(moveTo(odd, d(17), 20))).toBe("17 14:30 - 17 15:15");
  // Not over midnight, either way: an end at 00:00 is the last.
  expect(read(moveTo(dentist, d(16), 900))).toBe("16 23:00 - 17 00:00");
  expect(read(moveTo(dentist, d(16), -900))).toBe("16 00:00 - 16 01:00");
});

test("gets longer or shorter from either end, never under a quarter of an hour", () => {
  const dentist = span(14, 0, 15, 0);
  expect(read(resizeTo(dentist, "end", 14))).toBe("16 14:00 - 16 15:15");
  expect(read(resizeTo(dentist, "end", -500))).toBe("16 14:00 - 16 14:15");
  expect(read(resizeTo(dentist, "end", 5000))).toBe("16 14:00 - 17 00:00");
  expect(read(resizeTo(dentist, "start", -30))).toBe("16 13:30 - 16 15:00");
  expect(read(resizeTo(dentist, "start", 500))).toBe("16 14:45 - 16 15:00");
  expect(spanMinutes({ start: d(16, 23), end: d(17) })).toBe(60);
});

test("a key goes to the next quarter hour, also from 14:05", () => {
  expect([stepMinutes(845, 1), stepMinutes(845, -1), stepMinutes(840, 1), stepMinutes(840, -1)]).toEqual([10, -5, 15, -15]);
  expect(read(moveTo(span(14, 5, 15, 0), d(16), stepMinutes(845, -1)))).toBe("16 14:00 - 16 14:55");
});

test("days: the times stay, over the change of clocks too", () => {
  expect(read(shiftDays({ start: d(26, 18), end: d(28, 9, 30) }, 3))).toBe("29 18:00 - 31 09:30");
});

test("an hour that does not exist in the family's zone becomes the next one that does", () => {
  const night: Span = { start: new Date(2027, 2, 27, 2, 15), end: new Date(2027, 2, 27, 3, 15) };
  // The same on a device whose own clocks skip that hour as on one in UTC, as in CI: run with TZ=Europe/Berlin too.
  for (const moved of [moveTo(night, d(28), 0), shiftDays(night, 1)]) {
    expect(read(onFamilyClock(moved, berlin))).toBe("28 03:15 - 28 04:15");
  }
  expect(onFamilyClock(span(14, 0, 15, 0, 28), berlin)).toEqual(span(14, 0, 15, 0, 28));
});

test("what is saved: the family's time as an instant; an end that was not touched keeps its own", () => {
  const before = { ...span(14, 0, 15, 0), allDay: false };
  const row = { start_at: "2027-03-16T13:00:00+00:00", end_at: "2027-03-16T14:00:00+00:00" };
  const times = timesAfterDrag(row, before, moveTo(before, d(29), 60), berlin.fromWall);
  // Summer time by then: 15:00 in Berlin is 13:00Z.
  expect(times).toEqual({ start_at: "2027-03-29T13:00:00.000Z", end_at: "2027-03-29T14:00:00.000Z", all_day: false, starts_on: null, ends_on: null });

  // 31 October 2027: 02:30 comes twice in Berlin. The event is in the second one.
  const second = { start_at: "2027-10-31T01:30:00+00:00", end_at: "2027-10-31T02:00:00+00:00" };
  const wall = { start: berlin.toWall(new Date(second.start_at)), end: berlin.toWall(new Date(second.end_at)), allDay: false };
  const longer = timesAfterDrag(second, wall, resizeTo(wall, "end", 30), berlin.fromWall);
  expect(longer).toMatchObject({ start_at: second.start_at, end_at: "2027-10-31T02:30:00.000Z" });

  const trip = { start: d(9), end: new Date(2027, 2, 11, 23, 59, 59, 999), allDay: true };
  expect(timesAfterDrag(row, trip, shiftDays(trip, 9), berlin.fromWall)).toMatchObject({ all_day: true, starts_on: "2027-03-18", ends_on: "2027-03-20" });
});

const event = (id: string, s: Span, more: Partial<CalendarEvent> = {}): CalendarEvent => ({ id, title: id, ...s, allDay: false, color: "#000", person_id: "jonas", calendar_id: "own", ...more });

test("a clash is the same person's other timed event, the first of them", () => {
  const events = [
    event("later", span(16, 30, 18, 0)), event("football", span(16, 0, 17, 0)), event("mama", span(15, 0, 18, 0), { person_id: "mama" }),
    event("day", span(0, 0, 23, 59), { allDay: true }), event("before", span(14, 0, 15, 30)),
  ];
  const dentist = event("dentist", span(14, 0, 15, 0));
  expect(clashOf([...events, dentist], dentist, span(15, 30, 16, 45))?.id).toBe("football");
  expect(clashOf(events, dentist, span(18, 0, 19, 0))).toBeNull();
  expect(clashOf(events, { ...dentist, person_id: undefined }, span(16, 0, 17, 0))).toBeNull();
});

test("what stays where it is", () => {
  const calendar = { id: "own", google_calendar_id: null, ics_url: null, caldav_url: null, caldav_server_url: null, caldav_read_only: null };
  const calendars = [calendar, { ...calendar, id: "feed", ics_url: "https://ics.invalid/a.ics" }];
  expect(whyItStays({ id: "a", calendar_id: "own" }, calendars)).toBeNull();
  expect(whyItStays({ id: "a", calendar_id: "feed" }, calendars)).toBe("readOnly");
  expect(whyItStays({ id: "a", calendar_id: "unknown" }, calendars)).toBe("readOnly");
  expect(whyItStays({ id: "a", calendar_id: "own", is_holiday: true }, calendars)).toBe("holiday");
  expect(whyItStays({ id: "bday:person:1@2027", calendar_id: undefined }, calendars)).toBe("birthday");
});

test("an event on its way is drawn once, at its new place", () => {
  const old = event("a", span(14, 0, 15, 0));
  const moved = event("a", span(16, 0, 17, 0));
  expect(withPending([old, event("b", span(9, 0, 10, 0))], new Map([["a", moved]])).map((e) => read(e))).toEqual(["16 16:00 - 16 17:00", "16 09:00 - 16 10:00"]);
  expect(withPending([], new Map([["a", moved]]))).toEqual([moved]);
  // "All events" has made the occurrence again under another id.
  expect(withPending([event("new", span(16, 0, 17, 0), { series_id: "s" })], new Map([["a", { ...moved, series_id: "s" }]])).map((e) => e.id)).toEqual(["new"]);
});
