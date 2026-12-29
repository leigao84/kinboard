import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/server";
import { requireCronAuth } from "@/lib/cron-auth";
import { recordJobRun } from "@/lib/job-runs";
import { errorText } from "@/lib/api-error";
import { familyHourPassed, readFamilyTimeZone } from "@/lib/family-time";
import { reminderDay, reminderSince } from "@/lib/notifications/daily-reminder";
// 29 February is reminded about before 1 March in a year without one: the
// day the birthdays page and the Integration API name (lib/birthday.ts).
import { birthdayReminderDue, calendarDayOf, nextBirthdayOn } from "@/lib/birthday";

export const dynamic = "force-dynamic";

interface BirthdayRow {
  id: string;
  family_id: string;
  name: string;
  date: string; // Postgres DATE, serialized as "YYYY-MM-DD"
  notify_days_before: number | null;
  notify_on_day: boolean;
}

/** The family's clock hour a birthday reminder is meant for. */
const SEND_HOUR = 7;

/**
 * POST /api/cron/birthday-reminders
 * Runs every quarter of an hour (lib/schedule/jobs.ts). For every family
 * whose 07:00 has come since the last run, on the family's own clock, queues
 * a scheduled_notifications row for each birthday a reminder is due for that
 * day (birthdayReminderDue: ahead, on the day, or both). process-notifications
 * then delivers them, honoring quiet hours and the per-device
 * birthday_reminders preference.
 *
 * Idempotent: the rows already queued for the same birthday, sent or not, say
 * what the family was told about this year's.
 */
export async function POST(request: NextRequest) {
  const denied = await requireCronAuth(request);
  if (denied) return denied;
  return recordJobRun("birthday-reminders", () => run());
}

async function run(): Promise<Response> {
  const db = createAdminClient();
  const now = new Date();
  const since = await reminderSince("birthday-reminders", now, db);

  const { data, error: birthdaysError } = await db
    .from("birthdays")
    .select("id, family_id, name, date, notify_days_before, notify_on_day")
    // The service role sees the recycle bin too; a binned birthday is gone.
    .is("deleted_at", null);

  if (birthdaysError) {
    console.error("[birthday-reminders] Error fetching birthdays:", errorText(birthdaysError));
    return NextResponse.json({ error: "Failed to fetch birthdays" }, { status: 500 });
  }

  const byFamily = new Map<string, BirthdayRow[]>();
  for (const birthday of (data ?? []) as BirthdayRow[]) {
    byFamily.set(birthday.family_id, [...(byFamily.get(birthday.family_id) ?? []), birthday]);
  }

  let scheduled = 0;
  let failed = 0;

  for (const [familyId, birthdays] of byFamily) {
    try {
      // The family's own zone (Settings → Language), else the server's.
      const timeZone = await readFamilyTimeZone(familyId, db);
      const day = familyHourPassed(now, since, timeZone, SEND_HOUR);
      if (!day) continue;

      const { data: queued, error: queuedError } = await db
        .from("scheduled_notifications")
        .select("scheduled_for, data, related_entity_id")
        .eq("notification_type", "birthday_reminder")
        .eq("family_id", familyId);
      // Unread is not "never told": queueing anyway could remind twice.
      if (queuedError) throw queuedError;

      for (const birthday of birthdays) {
        const [, month, dayOfMonth] = birthday.date.split("-").map(Number);
        if (!month || !dayOfMonth) {
          console.error(`[birthday-reminders] Unparseable date for birthday ${birthday.id}: ${birthday.date}`);
          continue;
        }
        const { date, daysUntil } = nextBirthdayOn(month, dayOfMonth, calendarDayOf(day));
        const told = (queued ?? [])
          .filter((row) => row.related_entity_id === birthday.id)
          .map((row) => ({ day: reminderDay(row, timeZone), daysUntil: Number((row.data as { days_until?: string } | null)?.days_until ?? 0) }));
        if (!birthdayReminderDue({ ...birthday, date, daysUntil, told })) continue;

        const { error } = await db.from("scheduled_notifications").insert({
          family_id: familyId,
          notification_type: "birthday_reminder",
          scheduled_for: now.toISOString(),
          title: birthday.name,
          body: null,
          data: {
            day,
            birthday_id: birthday.id,
            name: birthday.name,
            days_until: String(daysUntil),
          },
          related_entity_type: "birthday",
          related_entity_id: birthday.id,
        });
        if (error) throw error;
        scheduled++;
      }
    } catch (error) {
      // The others still get theirs; this family is tried again next run.
      console.error(`[birthday-reminders] Family ${familyId}: ${errorText(error)}`);
      failed++;
    }
  }

  if (scheduled > 0 || failed > 0) console.log(`[birthday-reminders] Scheduled ${scheduled}, failed ${failed}`);

  return NextResponse.json(
    { scheduled, failed, timestamp: new Date().toISOString() },
    { status: failed > 0 ? 500 : 200 },
  );
}
