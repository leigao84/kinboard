import { parseISO } from "date-fns";

/**
 * Parse a "YYYY-MM-DD" birthday string as a LOCAL date (not UTC).
 * Appends T12:00:00 so timezone offsets never shift the calendar day.
 */
export function parseBirthdayDate(dateStr: string): Date {
  return parseISO(dateStr + "T12:00:00");
}

/** A calendar day as plain numbers, month 1-12: no clock, no time zone. */
export interface CalendarDay {
  y: number;
  m: number;
  d: number;
}

/** Whether `year` has a 29 February. */
export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * The day a birthday on `month`/`day` falls on in `year`.
 *
 * THE 29 February rule, the only copy: in a year without one it is
 * celebrated on 1 March, as most calendar apps do. The birthdays page, the
 * calendar, Home, the reminder job (api/cron/birthday-reminders), the
 * Integration API's list (lib/integration-birthdays.ts) and its family
 * summary all come here, so they all name the same day. (The summary once
 * said 28 February, a day before everything else.)
 */
export function birthdayInYear(year: number, month: number, day: number): CalendarDay {
  if (month === 2 && day === 29 && !isLeapYear(year)) return { y: year, m: 3, d: 1 };
  return { y: year, m: month, d: day };
}

const dayNumber = (c: CalendarDay) => Date.UTC(c.y, c.m - 1, c.d) / 86_400_000;

/**
 * The next day a birthday on `month`/`day` falls on, from `today` (today
 * counts), and how many days away that is. Calendar-day arithmetic in UTC
 * on plain numbers, so neither a zone nor a DST change can move it by a day.
 */
export function nextBirthdayOn(month: number, day: number, today: CalendarDay): { date: CalendarDay; daysUntil: number } {
  let date = birthdayInYear(today.y, month, day);
  if (dayNumber(date) < dayNumber(today)) date = birthdayInYear(today.y + 1, month, day);
  return { date, daysUntil: dayNumber(date) - dayNumber(today) };
}

/** A `YYYY-MM-DD` string as a CalendarDay. */
export function calendarDayOf(key: string): CalendarDay {
  return { y: Number(key.slice(0, 4)), m: Number(key.slice(5, 7)), d: Number(key.slice(8, 10)) };
}

/** A CalendarDay as `YYYY-MM-DD`. */
export function calendarDayKey(c: CalendarDay): string {
  return `${c.y}-${String(c.m).padStart(2, "0")}-${String(c.d).padStart(2, "0")}`;
}

const dayOfDate = (date: Date): CalendarDay => ({ y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() });

function nextFrom(date: Date, now: Date) {
  return nextBirthdayOn(date.getMonth() + 1, date.getDate(), dayOfDate(now));
}

/**
 * The next occurrence (this year, or next year if already past), at local
 * midnight. `now` defaults to the current date; pass a tick value (see
 * `useToday`) so callers recompute when the calendar day rolls over.
 */
export function getNextBirthday(date: Date, now: Date = new Date()): Date {
  const { y, m, d } = nextFrom(date, now).date;
  return new Date(y, m - 1, d);
}

/** Whole days from today until the next birthday. */
export function getDaysUntilBirthday(date: Date, now: Date = new Date()): number {
  return nextFrom(date, now).daysUntil;
}

/** Current age in whole years; a birthday counts from the day it is celebrated on. */
export function getAge(date: Date, now: Date = new Date()): number {
  const next = nextFrom(date, now);
  const turns = next.date.y - date.getFullYear();
  return next.daysUntil === 0 ? turns : turns - 1;
}

/** Age the person turns on their next birthday. */
export function getUpcomingAge(date: Date, now: Date = new Date()): number {
  return nextFrom(date, now).date.y - date.getFullYear();
}

/**
 * `birthdays.notify_days_before` for "no reminder". The column is a day
 * count (default 7, the form offers 0 to 14, the Integration API takes 0 to
 * 60); a negative number asks for nothing (birthdayReminderDue). The form offers it as "Keine
 * Erinnerung", and the row that holds a family member's gift ideas starts
 * with it, so a member's birthday starts no push nobody asked for.
 */
export const NO_REMINDER = -1;

/** Whether a stored `notify_days_before` asks for a reminder (null is the column's default, 7). */
export function remindsAhead(notifyDaysBefore: number | null | undefined): boolean {
  return (notifyDaysBefore ?? 7) >= 0;
}

/**
 * How many days after its day a reminder ahead still goes out, for a birthday
 * entered late or a server that was off. Below the 30 days a sent reminder
 * stays on record (process-notifications' retention), so a missing record
 * always means nobody was told.
 */
const LATE_DAYS = 28;

/**
 * Whether the family should be reminded today of a birthday `daysUntil` days
 * away, on `date`: once ahead, from `notify_days_before` days before it on,
 * and once on the day when that is asked for (`notify_on_day`, or 0 days
 * ahead).
 *
 * `told` is what was already sent about this birthday: on which day, and how
 * many days ahead that was. Only this occurrence counts, give or take a day
 * (an older version's row, read in a time zone the family has since changed,
 * can be one off).
 */
export function birthdayReminderDue({ notify_days_before, notify_on_day, date, daysUntil, told }: {
  notify_days_before: number | null;
  notify_on_day?: boolean | null;
  date: CalendarDay;
  daysUntil: number;
  told: readonly { day: string; daysUntil: number }[];
}): boolean {
  if (!remindsAhead(notify_days_before)) return false;
  const ahead = notify_days_before ?? 7;
  const before = told
    .filter((t) => Math.abs(dayNumber(calendarDayOf(t.day)) + t.daysUntil - dayNumber(date)) <= 1)
    .map((t) => t.daysUntil);
  if (daysUntil === 0 && (ahead === 0 || notify_on_day)) return !before.includes(0);
  // Told earlier than now asked for (14 days ahead, then changed to 3) is not told yet.
  return daysUntil <= ahead && ahead - daysUntil <= LATE_DAYS && !before.some((d) => d <= ahead);
}

/**
 * The year a birthday is stored in when nobody knows the birth year.
 *
 * `birthdays.date` is a DATE and NOT NULL, so a birthday without a year still
 * needs one. 2400 because it is a leap year (29 February fits) and lies in the
 * future: every check below, and every older image that still runs the
 * `year < this year` test after a rollback, reads it as "no year" without
 * knowing about this constant. A year in the past (1904, Apple's 1604) would
 * read as a real one there and announce a 122nd birthday. Migration 102 keeps
 * `birthdays.year_known` in step with it.
 */
export const UNKNOWN_BIRTH_YEAR = 2400;

/** `YYYY-MM-DD` to store for a birthday on `month`/`day` whose year is unknown. */
export function yearlessBirthdayDate(month: number, day: number): string {
  return `${UNKNOWN_BIRTH_YEAR}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Whether a stored birthday actually carries a birth year.
 *
 * Two kinds of "no year" exist in stored data:
 *
 * - Since migration 102 a birthday without a year is stored in
 *   UNKNOWN_BIRTH_YEAR (and `year_known` is false). That year lies in the
 *   future, so the test below is false for it.
 * - Before that, leaving the year blank in the birthday form stored the
 *   date with the *current* year. Every age derived from it is 0, which is
 *   how "Nils turns 0" reached the dashboard for someone whose birth year
 *   nobody knew. A child genuinely born that year is indistinguishable from a
 *   missing year in those rows, and saying nothing is the better failure of
 *   the two. (Editing such a row in the form stores it the new way.)
 *
 * Check this before showing an age. `yearKnown` is the row's `year_known`
 * where the caller has it; false always wins.
 */
export function hasBirthYear(date: Date, now: Date = new Date(), yearKnown?: boolean | null): boolean {
  if (yearKnown === false) return false;
  return date.getFullYear() < now.getFullYear();
}

/** The same test on a stored `YYYY-MM-DD` string, in the family's `today` (`YYYY-MM-DD`). */
export function storedDateHasYear(date: string, today: string, yearKnown?: boolean | null): boolean {
  if (yearKnown === false) return false;
  return Number(date.slice(0, 4)) < Number(today.slice(0, 4));
}
