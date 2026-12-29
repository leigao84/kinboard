/**
 * What a child has at school on one date: the one place that decides it.
 *
 * Two things lie between the stored timetable and a day (#911):
 *
 *   - A and B weeks: a child whose school alternates two timetables has both
 *     on their `schedules` rows (`time_slots`, `time_slots_b`), and
 *     `people.schedule_week_a` says which weeks are A weeks
 *     (migrations/155_schedule_ab_weeks.sql).
 *   - One-day changes: a lesson that is cancelled, replaced, moved to another
 *     room or extra on that date (`schedule_changes`, migration 156).
 *
 * Every reader asks here with a date, never with a weekday: the timetable
 * page, Home, the screensaver, and through lib/school-days.ts the server's
 * reminders, the Integration API and the MCP tools.
 *
 * Pure and client-safe. Days are the family's calendar dates, YYYY-MM-DD.
 */
import { addDays } from "@/lib/local-date";
import { dayOfWeekOf } from "@/lib/school-day-rule";
import { parseLessons, type Lesson } from "@/lib/lesson";

export type SchoolWeek = "A" | "B";

/** The child, as far as their timetable goes. */
export interface TimetableChild {
  id: string;
  schedule_week_a?: string | null;
}

/** A `schedules` row, as far as a day goes. */
export interface ScheduleRow {
  person_id?: string | null;
  day_of_week: number;
  time_slots?: unknown;
  time_slots_b?: unknown;
}

/** A `schedule_changes` row, as far as a day goes. */
export interface ScheduleChange {
  person_id: string;
  day: string;
  period: number;
  start_time: string;
  end_time: string;
  cancelled: boolean;
  /** Another subject; null: the usual one. */
  subject: string | null;
  /** Another room; null: the usual one; "": none. */
  room: string | null;
  note: string | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The Monday of the week a day is in. */
export function mondayOf(day: string): string {
  return addDays(day, -((dayOfWeekOf(day) + 6) % 7));
}

/** Whether `day` is in an A or a B week for this child; null: they have one timetable for every week. */
export function schoolWeekOf(child: { schedule_week_a?: string | null } | null | undefined, day: string): SchoolWeek | null {
  const anchor = child?.schedule_week_a;
  if (!anchor || !DAY.test(anchor)) return null;
  const weeks = Math.round((Date.parse(`${mondayOf(day)}T12:00:00Z`) - Date.parse(`${mondayOf(anchor)}T12:00:00Z`)) / 604_800_000);
  if (!Number.isFinite(weeks)) return null;
  return weeks % 2 === 0 ? "A" : "B";
}

/** `schedule_week_a` that makes the week of `day` an A or a B week. */
export function anchorFor(day: string, week: SchoolWeek): string {
  return week === "A" ? mondayOf(day) : addDays(mondayOf(day), 7);
}

/** A weekday's stored lessons in an A or a B week. A B week nobody entered is the A week. */
export function storedSlots(row: Pick<ScheduleRow, "time_slots" | "time_slots_b"> | null | undefined, week: SchoolWeek | null): unknown {
  return week === "B" && Array.isArray(row?.time_slots_b) ? row.time_slots_b : row?.time_slots;
}

/** What is different about a lesson on this day, and what it usually is. */
export interface LessonChange {
  change?: "cancelled" | "changed" | "added";
  /** The subject this one stands in for. */
  insteadOf?: string;
  note?: string;
}

interface SlotLike {
  period: number | null;
  start: string | null;
  end: string | null;
  subject: string;
  room?: string | null;
}

/** A day's regular lessons with its changes laid over them, in clock order. Cancelled ones stay in, marked. */
export function withChanges<T extends SlotLike>(regular: readonly T[], changes: readonly ScheduleChange[]): (T & LessonChange)[] {
  const open = new Map(changes.map((c) => [c.period, c]));
  const out: (T & LessonChange)[] = [];
  for (const lesson of regular) {
    const c = lesson.period === null ? undefined : open.get(lesson.period);
    if (!c) {
      out.push(lesson);
      continue;
    }
    open.delete(c.period);
    const note = c.note?.trim() ? { note: c.note.trim() } : {};
    if (c.cancelled) {
      out.push({ ...lesson, ...note, change: "cancelled" });
      continue;
    }
    const subject = c.subject?.trim() || lesson.subject;
    out.push({
      ...lesson,
      ...note,
      subject,
      room: c.room === null ? lesson.room : c.room.trim() || null,
      change: "changed",
      ...(subject !== lesson.subject ? { insteadOf: lesson.subject } : {}),
    });
  }
  // What is left has no regular lesson in its period: an extra lesson, if it names one.
  for (const c of open.values()) {
    if (c.cancelled || !c.subject?.trim()) continue;
    out.push({
      period: c.period,
      start: c.start_time,
      end: c.end_time,
      subject: c.subject.trim(),
      room: c.room?.trim() || null,
      ...(c.note?.trim() ? { note: c.note.trim() } : {}),
      change: "added",
    } as T & LessonChange);
  }
  return out.sort(
    (a, b) => (a.start ?? "99:99").localeCompare(b.start ?? "99:99") || (a.period ?? Infinity) - (b.period ?? Infinity),
  );
}

/** The lessons that take place: what decides when school starts and ends, and what goes in the bag. */
export function takingPlace<T extends LessonChange>(lessons: readonly T[]): T[] {
  return lessons.filter((l) => l.change !== "cancelled");
}

/** Everything a day is made of, in the database's words. */
export interface TimetableRows {
  schedules: readonly ScheduleRow[] | null | undefined;
  changes: readonly ScheduleChange[] | null | undefined;
}

/** A child's lessons on `day`, read with `parse`. Says nothing about holidays (lib/school-day-rule.ts). */
export function lessonsOf<T extends SlotLike>(
  child: TimetableChild,
  day: string,
  { schedules, changes }: TimetableRows,
  parse: (slots: unknown) => T[],
): (T & LessonChange)[] {
  const dow = dayOfWeekOf(day);
  const row = schedules?.find((s) => s.person_id === child.id && s.day_of_week === dow);
  return withChanges(
    parse(storedSlots(row, schoolWeekOf(child, day))),
    (changes ?? []).filter((c) => c.person_id === child.id && c.day === day),
  );
}

export type DayLesson = Lesson & LessonChange;

/** `lessonsOf` as the screens read lessons. */
export function dayLessons(child: TimetableChild, day: string, rows: TimetableRows): DayLesson[] {
  return lessonsOf<DayLesson>(child, day, rows, parseLessons);
}
