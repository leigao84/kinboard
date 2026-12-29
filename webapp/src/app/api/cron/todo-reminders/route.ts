import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/server";
import { errorText } from "@/lib/api-error";
import { isVapidConfigured } from "@/lib/push-sender";
import { isTodoReminderDue } from "@/lib/todo-recurrence";
import type { TurnFields } from "@/lib/todo-turns";
import { familyHourPassed, familyMidnight, readFamilyTimeZone } from "@/lib/family-time";
import { TODO_REMINDER_TAG } from "@/lib/notifications/delivery";
import { remindedOn, reminderSince } from "@/lib/notifications/daily-reminder";
import { requireCronAuth } from "@/lib/cron-auth";
import { recordJobRun } from "@/lib/job-runs";

export const dynamic = "force-dynamic";


interface TodoRow extends TurnFields {
  id: string;
  family_id: string;
  title: string;
  completed: boolean;
  due_date: string | null;
  recurrence: string | null;
  last_completed: string | null;
  created_at: string | null;
}

/** The family's clock hour the task reminder is sent at: after the default quiet hours, which end at 07:00. */
const SEND_HOUR = 8;

/**
 * POST /api/cron/todo-reminders
 * Runs every quarter of an hour (lib/schedule/jobs.ts). For each family with
 * a subscribed device whose 08:00 has come since the last run, on the
 * family's own clock, queues ONE todo_reminder row naming the tasks due that
 * day or overdue. process-notifications delivers it within half a minute,
 * honoring quiet hours and the per-device todo_reminders preference.
 *
 * Idempotent: one reminder per family and day (remindedOn). Earlier
 * versions pushed at 08:00 UTC and left no row; what they sent is looked up in
 * the notification area, so the day of the update brings no second one.
 */
export async function POST(request: NextRequest) {
  const denied = await requireCronAuth(request);
  if (denied) return denied;
  return recordJobRun("todo-reminders", () => run());
}

async function run(): Promise<Response> {
  // Nobody can be told: not a failure, and nothing to queue.
  if (!isVapidConfigured()) return NextResponse.json({ scheduled: 0, skipped: "push_not_configured" });

  const db = createAdminClient();
  const now = new Date();

  // Get all families that have active push subscriptions
  const { data: familySubs, error: familySubsError } = await db
    .from("push_subscriptions")
    .select("family_id")
    .eq("is_active", true);

  // Unreadable is not "nobody subscribed": a failed run is tried again.
  if (familySubsError) {
    console.error("[todo-reminders] Could not read push subscriptions:", errorText(familySubsError));
    return NextResponse.json({ error: "Failed to read push subscriptions" }, { status: 500 });
  }

  const since = await reminderSince("todo-reminders", now, db);
  let scheduled = 0;
  let skipped = 0;
  let failed = 0;

  for (const familyId of new Set((familySubs ?? []).map((s) => s.family_id))) {
    try {
      const timeZone = await readFamilyTimeZone(familyId, db);
      const day = familyHourPassed(now, since, timeZone, SEND_HOUR);
      if (!day) continue;

      if ((await remindedOn(db, familyId, "todo_reminder", day, timeZone)) || (await pushedSince(db, familyId, familyMidnight(now, timeZone)))) {
        skipped++;
        continue;
      }

      const todos = await openTodos(db, familyId);
      // One rule with the task list and the badge, on the family's day.
      const dueTodos = todos.filter((todo) => isTodoReminderDue(todo, now, timeZone));
      if (dueTodos.length === 0) continue;

      const { error } = await db.from("scheduled_notifications").insert({
        family_id: familyId,
        notification_type: "todo_reminder",
        scheduled_for: now.toISOString(),
        // process-notifications words the push in the family's language.
        title: "Tasks due",
        body: null,
        data: { day, titles_json: JSON.stringify(dueTodos.map((t) => t.title)) },
      });
      if (error) throw error;
      scheduled++;
    } catch (error) {
      // The others still get theirs; this family is tried again next run.
      console.error(`[todo-reminders] Family ${familyId}: no reminder queued: ${errorText(error)}`);
      failed++;
    }
  }

  if (scheduled > 0 || failed > 0) {
    console.log(`[todo-reminders] Scheduled ${scheduled}, skipped ${skipped} (already reminded), failed ${failed}`);
  }

  return NextResponse.json(
    { scheduled, skipped, failed, timestamp: new Date().toISOString() },
    { status: failed > 0 ? 500 : 200 },
  );
}

/** Whether a device of the family was sent a task reminder since `since`, as the notification area recorded it. */
async function pushedSince(db: ReturnType<typeof createAdminClient>, familyId: string, since: Date): Promise<boolean> {
  const { data, error } = await db
    .from("device_notifications")
    .select("id")
    .eq("family_id", familyId)
    .like("tag", `${TODO_REMINDER_TAG}%`)
    .gte("created_at", since.toISOString())
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** The family's tasks that can be due: those not done, and every repeating one. */
async function openTodos(db: ReturnType<typeof createAdminClient>, familyId: string): Promise<TodoRow[]> {
  const { data: open, error: openError } = await db
    .from("todos")
    .select("*")
    .eq("family_id", familyId)
    .eq("completed", false)
    // The service role sees the recycle bin too; a binned task is gone.
    .is("deleted_at", null);
  if (openError) throw openError;
  const { data: recurring, error: recurringError } = await db
    .from("todos")
    .select("*")
    .eq("family_id", familyId)
    .neq("recurrence", "once")
    .not("recurrence", "is", null)
    .is("deleted_at", null);
  if (recurringError) throw recurringError;
  return [...new Map(([...(open ?? []), ...(recurring ?? [])] as TodoRow[]).map((t) => [t.id, t])).values()];
}
