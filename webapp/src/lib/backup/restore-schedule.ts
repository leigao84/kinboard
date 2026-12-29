/**
 * What a backup says about A and B weeks and one-day changes, held to what the
 * database takes. Only the restore needs it: kept out of lib/schedule-day.ts,
 * which the browser loads.
 */
import { isRealDate } from "@/lib/integration-meal-input";

/** A day the database takes, as `schedule_changes` checks it (migration 156). */
const restorableDay = (value: unknown): value is string =>
  typeof value === "string" && isRealDate(value) && value >= "2000-01-01" && value <= "2199-12-31";

/** `people.schedule_week_a` from a backup: a real date, or one timetable for every week. */
export function restorableWeekA(value: unknown): string | null {
  return restorableDay(value) ? value : null;
}

/**
 * A backup's `schedule_changes` rows the database would take, a too long text
 * cut and a second row for the same lesson left out: one row in a file that
 * somebody edited must not fail the whole restore.
 */
export function restorableScheduleChanges(rows: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : null);
  const clock = (value: unknown) => typeof value === "string" && /^\d{2}:\d{2}$/.test(value);
  const seen = new Set<string>();
  const out: Record<string, unknown>[] = [];
  for (const row of rows) {
    const { person_id, day, period, start_time, end_time } = row;
    if (!restorableDay(day) || !clock(start_time) || !clock(end_time)) continue;
    if (typeof period !== "number" || !Number.isInteger(period) || Math.abs(period) > 1_000_000) continue;
    const kept = {
      ...row,
      cancelled: row.cancelled === true,
      subject: text(row.subject, 200),
      room: text(row.room, 100),
      note: text(row.note, 300),
    };
    if (!kept.cancelled && kept.subject === null && kept.room === null && kept.note === null) continue;
    const key = `${person_id}|${day}|${period}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(kept);
  }
  return out;
}
