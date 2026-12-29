import type { createAdminClient } from "@/lib/db/server";
import { familyDateKey } from "@/lib/family-time";
import { lastOkRun } from "@/lib/job-runs";

/**
 * What the once-a-day reminder jobs share (tasks, birthdays, meals): which
 * families' hour has come since the last run, and whether a family was
 * already reminded for that day.
 */

type Db = ReturnType<typeof createAdminClient>;

/** The quarter-hour these jobs run at, for the first run of all. */
const RUN_EVERY_MS = 15 * 60_000;

/**
 * How late a reminder may still go out after the server was down at its hour.
 * Later than that the day is well under way, and it is left out.
 */
export const CATCH_UP_MS = 4 * 3_600_000;

/**
 * From when on a reminder hour is this run's to answer: the job's last good
 * run, at most CATCH_UP_MS ago. With no run on record (a new install, the
 * first run after an update) only the last quarter of an hour, so nothing
 * from earlier in the day is sent on top of what went out before. Throws when
 * the last run cannot be read.
 */
export async function reminderSince(job: string, now: Date, db: Db): Promise<Date> {
  const last = await lastOkRun(job, db);
  if (!last) return new Date(now.getTime() - RUN_EVERY_MS);
  return new Date(Math.max(last.getTime(), now.getTime() - CATCH_UP_MS));
}

/**
 * The family's day a queued reminder is for. Rows carry it (`data.day`), so
 * it stays the same when the family changes its time zone; one queued by an
 * older version does not, and is read off the time it was queued for.
 */
export function reminderDay(row: { scheduled_for: string; data: unknown }, timeZone: string): string {
  const day = (row.data as { day?: unknown } | null)?.day;
  return typeof day === "string" ? day : familyDateKey(new Date(row.scheduled_for), timeZone);
}

/**
 * Whether the family already has a reminder of this type for `day`, sent or
 * still queued. Throws when that cannot be read: queueing anyway could remind
 * twice.
 */
export async function remindedOn(db: Db, familyId: string, type: string, day: string, timeZone: string): Promise<boolean> {
  const { data, error } = await db
    .from("scheduled_notifications")
    .select("scheduled_for, data")
    .eq("notification_type", type)
    .eq("family_id", familyId);
  if (error) throw error;
  return (data ?? []).some((row) => reminderDay(row, timeZone) === day);
}
