import type { SignalSchoolBreak } from "@/lib/attention/types";
import { addDays } from "@/lib/local-date";
import { nextSchoolDay, schoolDayStatusOn } from "@/lib/school-day-rule";
import { packItemsForSubject, type PackItemConfig } from "@/lib/schedule-pack-items";
import { lessonsOf, takingPlace, type LessonChange, type ScheduleChange, type ScheduleRow } from "@/lib/timetable-day";

/**
 * The children's lessons on the screensaver (#282): which day, and for each
 * child with lessons that day, the subjects and what to bring. So a family
 * sees at a glance, from across the kitchen, that today is a PE day.
 *
 * The day follows the schedule widget: today when it is a school day, and
 * from the widget's "next school day from" time in the evening the next
 * school day any child has lessons on, past weekends and holidays. A day off
 * with no evening preview shows nothing; the screensaver has no room to say
 * "no school" for every child.
 */

interface PersonLike {
  id: string;
  name: string;
  is_child?: boolean | null;
  color?: string | null;
  schedule_week_a?: string | null;
}

export interface LessonRow {
  personId: string;
  name: string;
  color: string | null;
  /** Each subject that takes place, once, in the order of the day. */
  subjects: string[];
  /** The same with the day's changes: a cancelled subject too, and which ones are different. */
  lessons: SaverLesson[];
  /** What the day's subjects need, each item once. */
  bring: string[];
}

export type SaverLesson = { subject: string; change?: LessonChange["change"] };

export interface ScreensaverLessons {
  /** The day shown, `YYYY-MM-DD`. */
  day: string;
  when: "today" | "tomorrow" | "later";
  rows: LessonRow[];
}

type Slot = { period: number | null; start: string | null; end: string | null; subject: string };

/** Stored lessons for a list of subjects: a time is only for the order, so one without any still counts. */
function subjectSlots(slots: unknown): Slot[] {
  if (!Array.isArray(slots)) return [];
  return slots
    .filter((s): s is Partial<Slot> & { subject: string } => !!s && typeof s.subject === "string" && s.subject.trim() !== "")
    .map((s) => ({ period: s.period ?? null, start: s.start ?? null, end: s.end ?? null, subject: s.subject.trim() }));
}

/** Each subject once per kind of change. */
function onceEach(lessons: readonly (Slot & LessonChange)[]): SaverLesson[] {
  const seen = new Set<string>();
  const out: SaverLesson[] = [];
  for (const { subject, change } of lessons) {
    const key = `${change ?? ""}|${subject}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(change ? { subject, change } : { subject });
  }
  return out;
}

export function lessonsForScreensaver(args: {
  people: readonly PersonLike[];
  schedules: readonly ScheduleRow[];
  /** The family's one-day changes, this week's and later. */
  changes?: readonly ScheduleChange[];
  breaks: readonly SignalSchoolBreak[];
  packItems: PackItemConfig[];
  todayKey: string;
  /** "HH:MM" now, the device's wall clock. */
  nowTime: string;
  /** The schedule widget's setting: "off", or "HH:MM" from which the next school day shows. */
  tomorrowFrom: string;
}): ScreensaverLessons | null {
  const children = args.people.filter((p) => p.is_child);
  const lessonsOn = (child: PersonLike, date: string) =>
    lessonsOf(child, date, { schedules: args.schedules, changes: args.changes }, subjectSlots);
  const anyLessons = (_dow: number, date: string) => children.some((c) => takingPlace(lessonsOn(c, date)).length > 0);

  let day: string | null = null;
  let when: ScreensaverLessons["when"] = "today";
  const preview = args.tomorrowFrom !== "off" && args.nowTime >= args.tomorrowFrom;
  if (preview) {
    const next = nextSchoolDay(args.todayKey, args.breaks, { hasLessons: anyLessons });
    if (next) {
      day = next.date;
      when = next.date === addDays(args.todayKey, 1) ? "tomorrow" : "later";
    }
  } else if (schoolDayStatusOn(args.todayKey, args.breaks).school_day) {
    day = args.todayKey;
  }
  if (!day) return null;

  const rows: LessonRow[] = [];
  for (const child of children) {
    const lessons = lessonsOn(child, day);
    if (lessons.length === 0) continue;
    const subjects = [...new Set(takingPlace(lessons).map((l) => l.subject))];
    const bring = [...new Set(subjects.flatMap((s) => packItemsForSubject(s, args.packItems)))];
    rows.push({ personId: child.id, name: child.name, color: child.color ?? null, subjects, lessons: onceEach(lessons), bring });
  }
  return rows.length > 0 ? { day, when, rows } : null;
}
