import { test, expect } from "@playwright/test";
import {
  checkEventForm,
  eventFormFromEvent,
  eventTimesForSave,
  formWallRange,
  newEventForm,
  timeInputValue,
  withStart,
} from "../src/lib/calendar-event-form";
import { fromFamilyWall } from "../src/lib/family-wall-time";

/**
 * The calendar's add and edit form, as plain functions (calendar/page.tsx
 * calls them; nothing here needs a browser).
 *
 * 1. A timed event over several days keeps its end when it is saved. With one
 *    date for a timed event, "Klassenfahrt Harz", Wed 08:00 to Fri 16:00, came
 *    back from a rename as Wed 08:00 to Wed 16:00, in the database and at
 *    Google or CalDAV.
 * 2. The form is filled with 24-hour times, also in a 12-hour household:
 *    `<input type="time">` rejects the display time "8:30 AM", shows nothing,
 *    and Save throws "Invalid time value".
 * 3. A new event starts on the full minute, not at the clock's 09:00:22.566.
 *
 * Local dates throughout; the zone appears only where a save turns the
 * family's wall time into an instant.
 */

const at = (y: number, m: number, d: number, h = 0, min = 0, s = 0, ms = 0) => new Date(y, m - 1, d, h, min, s, ms);
const BERLIN = "Europe/Berlin";
const berlinWall = (wall: Date) => fromFamilyWall(wall, BERLIN);

test.describe("a timed event over several days", () => {
  // Wed 9 Dec 08:00 to Fri 11 Dec 16:00, Berlin (UTC+1).
  const trip = { start: at(2026, 12, 9, 8), end: at(2026, 12, 11, 16), allDay: false };

  test("opens in the form with both of its days", () => {
    const form = eventFormFromEvent(trip);
    expect(form.allDay).toBe(false);
    expect(form.startDate.getDate()).toBe(9);
    expect(form.endDate.getDate(), "the end day is the trip's last day, not its first").toBe(11);
    expect(form.startTime).toBe("08:00");
    expect(form.endTime).toBe("16:00");
  });

  test("saved unchanged, it keeps its three days — the instants that go to the database and to Google", () => {
    const saved = eventTimesForSave(eventFormFromEvent(trip), berlinWall);
    expect(saved).toEqual({
      start_at: "2026-12-09T07:00:00.000Z",
      // Was 2026-12-09T15:00:00.000Z: the end rebuilt on the start's day.
      end_at: "2026-12-11T15:00:00.000Z",
      all_day: false,
      starts_on: null,
      ends_on: null,
    });
  });

  test("an evening past midnight can be entered and saved", () => {
    const form = { ...newEventForm(at(2026, 12, 12)), startTime: "20:00", endDate: at(2026, 12, 13), endTime: "01:30" };
    expect(checkEventForm(form)).toBeNull();
    const saved = eventTimesForSave(form, berlinWall);
    expect(saved.start_at).toBe("2026-12-12T19:00:00.000Z");
    expect(saved.end_at).toBe("2026-12-13T00:30:00.000Z");
  });

  test("an end before the start is refused", () => {
    const form = { ...newEventForm(at(2026, 12, 12)), startTime: "20:00", endTime: "01:00" };
    expect(checkEventForm(form), "20:00 to 01:00 on one day ends before it starts").toBe("endBeforeStart");
  });
});

test.describe("a 12-hour household", () => {
  test("the form holds 24-hour values, whatever the clock shows", () => {
    // The display form for a 12-hour clock is "8:30 AM"; a time input takes only "08:30".
    expect(timeInputValue(at(2026, 12, 8, 8, 30))).toBe("08:30");
    expect(timeInputValue(at(2026, 12, 8, 20, 5))).toBe("20:05");
    expect(timeInputValue(at(2026, 12, 8, 0, 0))).toBe("00:00");
    const form = eventFormFromEvent({ start: at(2026, 12, 8, 8, 30), end: at(2026, 12, 8, 9, 15), allDay: false });
    expect(form.startTime).toMatch(/^\d{2}:\d{2}$/);
    expect(form.endTime).toBe("09:15");
  });

  test("a time the input could not read is a problem the form reports, not a thrown error", () => {
    const form = { ...newEventForm(at(2026, 12, 8)), startTime: "8:30 AM" };
    expect(checkEventForm(form)).toBe("badTime");
    const empty = { ...newEventForm(at(2026, 12, 8)), endTime: "" };
    expect(checkEventForm(empty)).toBe("badTime");
    expect(() => formWallRange(form)).not.toThrow();
  });
});

test.describe("seconds", () => {
  test("a new event starts and ends on the minute", () => {
    // The day handed in carries the moment it was picked, seconds and all.
    const form = newEventForm(at(2026, 12, 16, 14, 37, 22, 566));
    const range = formWallRange(form)!;
    expect(range.start).toEqual(at(2026, 12, 16, 9, 0));
    expect(range.end).toEqual(at(2026, 12, 16, 10, 0));
    const saved = eventTimesForSave(form, berlinWall);
    expect(saved.start_at).toBe("2026-12-16T08:00:00.000Z");
    expect(saved.end_at).toBe("2026-12-16T09:00:00.000Z");
  });
});

test.describe("all-day events", () => {
  test("keep their picked days, first and last", () => {
    // Drawn from the evening of the last day's end (calendar-event.ts): the last day is the 11th.
    const event = { start: at(2026, 12, 10), end: at(2026, 12, 11, 23, 59, 59, 999), allDay: true };
    const form = eventFormFromEvent(event);
    expect(form.allDay).toBe(true);
    expect(form.startDate.getDate()).toBe(10);
    expect(form.endDate.getDate()).toBe(11);
    const saved = eventTimesForSave(form, berlinWall);
    expect(saved).toMatchObject({ all_day: true, starts_on: "2026-12-10", ends_on: "2026-12-11" });
  });

  test("an old exclusive-midnight end is still the day before", () => {
    const form = eventFormFromEvent({ start: at(2026, 12, 16), end: at(2026, 12, 17), allDay: true });
    expect(form.endDate.getDate()).toBe(16);
  });
});

test.describe("moving the start", () => {
  test("keeps the event's length, across days too", () => {
    const form = eventFormFromEvent({ start: at(2026, 12, 9, 8), end: at(2026, 12, 11, 16), allDay: false });
    const moved = withStart(form, { date: at(2026, 12, 16) });
    expect(moved.startDate.getDate()).toBe(16);
    expect(moved.endDate.getDate()).toBe(18);
    expect(moved.endTime).toBe("16:00");
    const later = withStart(newEventForm(at(2026, 12, 8)), { time: "23:30" });
    expect(later.endDate.getDate(), "an hour from 23:30 ends the next day").toBe(9);
    expect(later.endTime).toBe("00:30");
  });

  test("all day, the last day moves with the first", () => {
    const form = { ...newEventForm(at(2026, 12, 8)), allDay: true, endDate: at(2026, 12, 10) };
    const moved = withStart(form, { date: at(2026, 12, 20) });
    expect(moved.endDate.getDate()).toBe(22);
  });
});
