import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/server";
import { VISIBLE_CALENDARS } from "@/lib/google-calendar-reconcile";
import { formatEventTime } from "@/lib/notifications/format";
import { getFamilyFormat } from "@/lib/family-locale";
import { getPushTranslator } from "@/lib/notifications/messages";
import { requireCronAuth } from "@/lib/cron-auth";
import { recordJobRun } from "@/lib/job-runs";
import { familyTimeZone } from "@/lib/family-time";
import { eventReminderLeads, type DevicePreferences } from "@/lib/notifications/delivery";

export const dynamic = "force-dynamic";

// How far past the lead time to look: the cron interval, so that a reminder is
// queued before it is due rather than up to five minutes after.
const LOOK_AHEAD_MINUTES = 5;

interface EventRow {
  id: string;
  calendar_id: string;
  title: string;
  start_at: string;
  family_id: string;
}

/**
 * POST /api/cron/schedule-event-reminders
 * Runs every 5 minutes via Ofelia. For each family with active push subscriptions,
 * and for each lead time its devices chose, finds events starting within it
 * and inserts a row into scheduled_notifications, which process-notifications
 * sends to the devices with that lead time. Idempotent — skips events that
 * already have a scheduled_notifications row (processed or not) for this exact
 * occurrence (matched on start_at) and lead time. We deliberately don't filter
 * on processed = false: an event stays in the window until it starts, long
 * after process-notifications sent its reminder and flipped processed = true,
 * so an unprocessed-only check would let the next 5-min tick re-insert and
 * double-send. Scoping on start_at instead of "any row ever" still lets a
 * rescheduled event (new start_at) get a fresh reminder.
 *
 * An event entered, or a server back up, less than the lead time before the
 * start is reminded about at once; one that has started is not.
 *
 * All-day events are skipped — "in 30 min" is semantically meaningless for them.
 *
 * A failed read is a failed run (500), never "nothing to do": the job log is
 * the only place anyone would see it. The next tick looks again.
 */
export async function POST(request: NextRequest) {
  const denied = await requireCronAuth(request);
  if (denied) return denied;
  return recordJobRun("schedule-event-reminders", () => run());
}

async function run(): Promise<Response> {
  const db = createAdminClient();

  // Collect families that have at least one active push subscription
  const { data: subsData, error: subsError } = await db
    .from("push_subscriptions")
    .select("family_id, device_id")
    .eq("is_active", true);

  if (subsError) {
    console.error("[schedule-event-reminders] Could not read push subscriptions:", subsError);
    return NextResponse.json({ error: "Failed to read push subscriptions" }, { status: 500 });
  }

  const subsByFamily = new Map<string, { device_id: string }[]>();
  for (const sub of (subsData ?? []) as { family_id: string; device_id: string }[]) {
    subsByFamily.set(sub.family_id, [...(subsByFamily.get(sub.family_id) ?? []), sub]);
  }

  let totalScheduled = 0;
  let totalSkipped = 0;
  let totalFailed = 0;

  for (const [familyId, subscriptions] of subsByFamily) {
    const { data: prefsData, error: prefsError } = await db
      .from("notification_preferences")
      .select("device_id, calendar_reminders, default_event_reminder_minutes")
      .eq("family_id", familyId);

    // Unreadable preferences say nothing about who wants a reminder, or when.
    if (prefsError) {
      console.error(`[schedule-event-reminders] Could not read preferences of family ${familyId}:`, prefsError);
      totalFailed++;
      continue;
    }

    const leads = eventReminderLeads(subscriptions, (prefsData ?? []) as DevicePreferences[]);
    if (leads.length === 0) continue;

    // process-notifications words the push itself again; the stored body was
    // German for everyone ("Beginnt um …") and is now the family's.
    const { locale, clockLocale } = await getFamilyFormat(familyId, db);
    const t = getPushTranslator(locale);
    const timeZone = await familyTimeZone(familyId, db);

    for (const reminderMinutes of leads) {
      const now = new Date();
      const rangeEnd = new Date(now.getTime() + (reminderMinutes + LOOK_AHEAD_MINUTES) * 60 * 1000);

      // Fetch the family's non-all-day events from now to the lead time
      const { data: eventsData, error: eventsError } = await db
        .from("events")
        .select("id, calendar_id, title, start_at, calendars!inner(family_id)")
        .eq("calendars.family_id", familyId)
        // Not an unticked Google calendar (lib/google-calendar-reconcile.ts).
        .or(VISIBLE_CALENDARS, { referencedTable: "calendars" })
        .eq("all_day", false)
        .gt("start_at", now.toISOString())
        .lte("start_at", rangeEnd.toISOString());

      if (eventsError) {
        console.error(`[schedule-event-reminders] Error fetching events for family ${familyId}:`, eventsError);
        totalFailed++;
        continue;
      }

      if (!eventsData || eventsData.length === 0) {
        continue;
      }

      // Flatten the joined result into a typed array
      const events: EventRow[] = (eventsData as unknown as Array<{
        id: string;
        calendar_id: string;
        title: string;
        start_at: string;
        calendars: { family_id: string };
      }>).map((e) => ({
        id: e.id,
        calendar_id: e.calendar_id,
        title: e.title,
        start_at: e.start_at,
        family_id: e.calendars.family_id,
      }));

      for (const event of events) {
        // Idempotency: check for a scheduled_notifications row already enqueued
        // for this exact event occurrence (see doc comment above for why we don't
        // filter on processed = false here) and this lead time. A row without one
        // was queued before reminders carried it, and is for every device.
        const { data: existing, error: existingError } = await db
          .from("scheduled_notifications")
          .select("data")
          .eq("notification_type", "calendar_reminder")
          .eq("related_entity_id", event.id)
          .eq("data->>start_at", event.start_at);

        if (existingError) {
          // Not known to be new: queueing it anyway could remind twice.
          console.error(`[schedule-event-reminders] Could not check event ${event.id}:`, existingError);
          totalFailed++;
          continue;
        }

        const queuedLeads = ((existing ?? []) as { data: { reminder_minutes?: string } | null }[]).map((q) => q.data?.reminder_minutes);
        if (queuedLeads.some((lead) => lead === undefined || lead === String(reminderMinutes))) {
          totalSkipped++;
          continue;
        }

        // scheduled_for = event.start_at - reminderMinutes
        const scheduledFor = new Date(
          new Date(event.start_at).getTime() - reminderMinutes * 60 * 1000
        );

        const timeStr = formatEventTime(event.start_at, clockLocale, timeZone);

        const { error: insertError } = await db
          .from("scheduled_notifications")
          .insert({
            family_id: familyId,
            notification_type: "calendar_reminder",
            scheduled_for: scheduledFor.toISOString(),
            title: event.title,
            body: t("eventStartsAt", { time: timeStr }),
            data: {
              event_id: event.id,
              calendar_id: event.calendar_id,
              start_at: event.start_at,
              reminder_minutes: String(reminderMinutes),
            },
            related_entity_type: "event",
            related_entity_id: event.id,
          });

        if (insertError) {
          console.error(`[schedule-event-reminders] Insert failed for event ${event.id}:`, insertError);
          totalFailed++;
          continue;
        }

        totalScheduled++;
      }
    }
  }

  console.log(`[schedule-event-reminders] Done. Scheduled ${totalScheduled}, skipped ${totalSkipped} (already queued), failed ${totalFailed}`);

  return NextResponse.json(
    {
      scheduled: totalScheduled,
      skipped: totalSkipped,
      failed: totalFailed,
      timestamp: new Date().toISOString(),
    },
    { status: totalFailed > 0 ? 500 : 200 },
  );
}
