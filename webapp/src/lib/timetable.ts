/**
 * The timetable's rules that do not need a screen: which bell times a child
 * follows, which cells of the week are a free period, which day the page leads
 * with, and what goes in the bag. How a day's lessons are read is lib/lesson.ts.
 *
 * Pure and client-safe (no database), so the page, the settings page and the
 * specs in e2e/timetable-rules.spec.ts read the same answers.
 */
import type { Lesson } from "@/lib/lesson";
import { packItemsForSubject, type PackItemConfig } from "@/lib/schedule-pack-items";

/** One bell time. `num` is an identity that survives deletions, not a position (#246). */
export interface PeriodConfig {
  num: number;
  start: string;
  end: string;
}

/** The family's list of bell times, a setting. */
export const PERIODS_SETTING_KEY = "schedule_periods";

/**
 * The bell times of a family that never saved any. The migration that keeps
 * lessons on their bell times (126_schedule_bell_times.sql,
 * schedule_family_periods) carries the same list; e2e/schedule-bell-times-db
 * .spec.ts holds the two to each other.
 */
export const DEFAULT_PERIODS: PeriodConfig[] = [
  { num: 1, start: "08:00", end: "08:45" },
  { num: 2, start: "08:50", end: "09:35" },
  { num: 3, start: "09:50", end: "10:35" },
  { num: 4, start: "10:40", end: "11:25" },
  { num: 5, start: "11:40", end: "12:25" },
  { num: 6, start: "12:30", end: "13:15" },
  { num: 7, start: "14:00", end: "14:45" },
  { num: 8, start: "14:50", end: "15:35" },
];

const CLOCK = /^\d{2}:\d{2}$/;

/** Bell times that are usable, in clock order. */
export function cleanPeriods(raw: unknown): PeriodConfig[] {
  if (!Array.isArray(raw)) return [];
  const out: PeriodConfig[] = [];
  for (const p of raw) {
    if (!p || typeof p !== "object") continue;
    const { num, start, end } = p as Record<string, unknown>;
    if (typeof num !== "number" || !Number.isFinite(num)) continue;
    if (typeof start !== "string" || !CLOCK.test(start) || typeof end !== "string" || !CLOCK.test(end)) continue;
    out.push({ num, start, end });
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.num - b.num);
}

/**
 * The bell times a child follows: their own when they have them, else the
 * family's list, else the default. `own` says which, for the settings page.
 */
export function childPeriods(
  child: { schedule_periods?: unknown } | null | undefined,
  familyList: unknown,
): { periods: PeriodConfig[]; own: boolean } {
  const own = cleanPeriods(child?.schedule_periods);
  if (child?.schedule_periods != null && own.length > 0) return { periods: own, own: true };
  const family = cleanPeriods(familyList);
  return { periods: family.length > 0 ? family : DEFAULT_PERIODS, own: false };
}

/** One row of the week grid: a period, and the clock time it is labelled with. */
export interface PeriodRow {
  num: number;
  start: string;
  end?: string;
  /** A period lessons use that has no bell time in the list (the settings grid marks it). */
  orphan?: boolean;
}

/**
 * The week grid's rows, in clock order.
 *
 * Ordered by time, not by number: a "0. Stunde" added later gets the next
 * free number (9, say) and rings at 07:10, so by number it sorted last. The
 * child's bell times give each row its time; a period a lesson uses that no
 * longer has a bell time takes the earliest time a lesson in it starts.
 * The rows are the periods with a lesson on some day, and every bell time
 * between the week's first and last lesson, so a period nobody has on any
 * day still shows as the free period it is.
 */
export function periodRows(week: Lesson[][], bells: PeriodConfig[]): PeriodRow[] {
  const used = new Map<number, string>();
  for (const day of week) {
    for (const l of day) {
      const seen = used.get(l.period);
      if (seen === undefined || l.start < seen) used.set(l.period, l.start);
    }
  }
  const rows: PeriodRow[] = [];
  for (const [num, earliest] of used) {
    const bell = bells.find((b) => b.num === num);
    rows.push(bell ? { num, start: bell.start, end: bell.end } : { num, start: earliest });
  }
  if (rows.length > 0) {
    const first = rows.reduce((min, r) => (r.start < min ? r.start : min), rows[0].start);
    const last = rows.reduce((max, r) => (r.start > max ? r.start : max), rows[0].start);
    for (const bell of bells) {
      if (!used.has(bell.num) && bell.start > first && bell.start < last) {
        rows.push({ num: bell.num, start: bell.start, end: bell.end });
      }
    }
  }
  return rows.sort((a, b) => a.start.localeCompare(b.start) || a.num - b.num);
}

/**
 * What a cell of the week holds: a lesson, a free period (a gap between two
 * lessons of the day), or nothing (before the first lesson or after the
 * last: school has not started or is over, which is not a free period).
 */
export function cellKind(day: Lesson[], row: PeriodRow): "lesson" | "free" | "none" {
  if (day.some((l) => l.period === row.num)) return "lesson";
  if (day.length === 0) return "none";
  const first = day[0].start;
  const last = day[day.length - 1].start;
  return row.start > first && row.start < last ? "free" : "none";
}

/** "HH:MM" of a wall-clock Date. */
export function clockOf(now: Date): string {
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

/**
 * Which day the page leads with: today, or the next school day.
 *
 * Today while there is school today and it is not over. "Over" is the end of
 * the last lesson, unless the family set Home's timetable to show the next
 * school day from a time of day (`tomorrowFrom`, Settings → Home): then that
 * time, so the page and Home turn over together. On a day without lessons
 * (a weekend, a holiday, a break, or a weekday this child has none) the next
 * school day.
 */
export function focusDay(args: {
  now: string;
  todayIsSchoolDay: boolean;
  todayLessons: Lesson[];
  tomorrowFrom?: string | null;
}): "today" | "next" {
  const { now, todayIsSchoolDay, todayLessons, tomorrowFrom } = args;
  if (!todayIsSchoolDay || todayLessons.length === 0) return "next";
  if (tomorrowFrom && tomorrowFrom !== "off" && CLOCK.test(tomorrowFrom)) {
    return now >= tomorrowFrom ? "next" : "today";
  }
  const lastEnd = todayLessons.reduce((max, l) => (l.end > max ? l.end : max), "");
  return now > lastEnd ? "next" : "today";
}

/** What a day's lessons need, each subject once, in the order of the day. */
export function packListFor(
  lessons: Lesson[],
  packItems: PackItemConfig[],
): { subject: string; items: string[] }[] {
  const seen = new Set<string>();
  const out: { subject: string; items: string[] }[] = [];
  for (const l of lessons) {
    if (seen.has(l.subject)) continue;
    seen.add(l.subject);
    const items = packItemsForSubject(l.subject, packItems);
    if (items.length > 0) out.push({ subject: l.subject, items });
  }
  return out;
}
