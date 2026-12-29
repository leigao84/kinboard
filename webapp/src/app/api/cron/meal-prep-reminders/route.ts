import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/server";
import { requireCronAuth } from "@/lib/cron-auth";
import { recordJobRun } from "@/lib/job-runs";
import { errorText } from "@/lib/api-error";
import { addDays, familyHourPassed, readFamilyTimeZone } from "@/lib/family-time";
import { remindedOn, reminderSince } from "@/lib/notifications/daily-reminder";

export const dynamic = "force-dynamic";

interface MealPlanEntryRow {
  id: string;
  date: string; // Postgres DATE, serialized as "YYYY-MM-DD"
  meal_type: "breakfast" | "lunch" | "dinner" | "snack";
  note: string | null;
  created_at: string;
  recipe: { title: string } | null;
  meal_plan: { id: string; family_id: string } | null;
}

// Deterministic ordering for same-day entries — matches the meal-planner
// UI's MEAL_TYPES order (src/hooks/use-meal-planner.ts), not Postgres's
// default alphabetical text sort ("breakfast" < "dinner" < "lunch" < "snack").
const MEAL_TYPE_ORDER = ["breakfast", "lunch", "dinner", "snack"] as const;

/** The family's clock hour the meal-prep reminder is meant for. */
const SEND_HOUR = 18;

function entryTitle(entry: MealPlanEntryRow): string {
  return entry.recipe?.title || entry.note || "";
}

/**
 * POST /api/cron/meal-prep-reminders
 * Runs every quarter of an hour (lib/schedule/jobs.ts). For every family
 * whose 18:00 has come since the last run, on the family's own clock, and
 * that has meal-plan entries dated its tomorrow, queues ONE
 * meal_prep_reminder row listing those meals. process-notifications then
 * delivers it, honoring quiet hours and the per-device meal_prep_reminders
 * preference.
 *
 * Idempotent: one reminder per family and day (remindedOn), sent or queued.
 */
export async function POST(request: NextRequest) {
  const denied = await requireCronAuth(request);
  if (denied) return denied;
  return recordJobRun("meal-prep-reminders", () => run());
}

async function run(): Promise<Response> {
  const db = createAdminClient();
  const now = new Date();
  // Every family's "tomorrow" is one of these days, whatever its zone
  // (UTC-12 to UTC+14 around the UTC date); each family's own is picked below.
  const utcToday = now.toISOString().slice(0, 10);

  const { data: entriesData, error: entriesError } = await db
    .from("meal_plan_entries")
    .select(
      `
      id,
      date,
      meal_type,
      note,
      created_at,
      recipe:recipes(title),
      meal_plan:meal_plans!inner(id, family_id)
    `
    )
    .gte("date", addDays(utcToday, -1))
    .lte("date", addDays(utcToday, 2))
    // The service role sees the recycle bin too; a binned entry is gone.
    .is("deleted_at", null);

  if (entriesError) {
    console.error("[meal-prep-reminders] Error fetching meal plan entries:", entriesError);
    return NextResponse.json({ error: "Failed to fetch meal plan entries" }, { status: 500 });
  }

  const entries = (entriesData || []) as MealPlanEntryRow[];

  if (entries.length === 0) {
    return NextResponse.json({ scheduled: 0, skipped: 0 });
  }

  const since = await reminderSince("meal-prep-reminders", now, db);
  let totalFailed = 0;
  /** Logs a family that could not be reminded; the others still are, and it is tried again next run. */
  const failed = (familyId: string, error: unknown) => {
    console.error(`[meal-prep-reminders] Family ${familyId}: no reminder queued: ${errorText(error)}`);
    totalFailed++;
  };

  // The families whose 18:00 has come, on their own zone's clock (Settings →
  // Language, else the server's), and the family's day it is.
  const slots = new Map<string, { day: string; timeZone: string }>();
  for (const familyId of new Set(entries.map((e) => e.meal_plan?.family_id).filter((id): id is string => !!id))) {
    try {
      const timeZone = await readFamilyTimeZone(familyId, db);
      const day = familyHourPassed(now, since, timeZone, SEND_HOUR);
      if (day) slots.set(familyId, { day, timeZone });
    } catch (error) {
      failed(familyId, error);
    }
  }

  // Group the entries dated each family's tomorrow by family
  const byFamily = new Map<string, { mealPlanId: string; entries: MealPlanEntryRow[] }>();
  for (const entry of entries) {
    const familyId = entry.meal_plan?.family_id;
    if (!familyId) continue;
    const slot = slots.get(familyId);
    if (!slot || entry.date.slice(0, 10) !== addDays(slot.day, 1)) continue;
    let group = byFamily.get(familyId);
    if (!group) {
      group = { mealPlanId: entry.meal_plan!.id, entries: [] };
      byFamily.set(familyId, group);
    }
    group.entries.push(entry);
  }

  let totalScheduled = 0;
  let totalSkipped = 0;

  for (const [familyId, group] of Array.from(byFamily.entries())) {
    const titles = group.entries
      .slice()
      .sort((a, b) => {
        const orderDiff = MEAL_TYPE_ORDER.indexOf(a.meal_type) - MEAL_TYPE_ORDER.indexOf(b.meal_type);
        if (orderDiff !== 0) return orderDiff;
        return a.created_at.localeCompare(b.created_at);
      })
      .map(entryTitle)
      .filter((title) => title.length > 0);

    if (titles.length === 0) continue;

    const slot = slots.get(familyId)!;
    try {
      if (await remindedOn(db, familyId, "meal_prep_reminder", slot.day, slot.timeZone)) {
        totalSkipped++;
        continue;
      }
    } catch (error) {
      failed(familyId, error);
      continue;
    }

    const { error: insertError } = await db
      .from("scheduled_notifications")
      .insert({
        family_id: familyId,
        notification_type: "meal_prep_reminder",
        scheduled_for: now.toISOString(),
        title: "Tomorrow's meals",
        body: null,
        data: {
          day: slot.day,
          meal_plan_id: group.mealPlanId,
          titles_json: JSON.stringify(titles),
          count: String(titles.length),
        },
        related_entity_type: "meal_plan",
        related_entity_id: group.mealPlanId,
      });

    if (insertError) {
      failed(familyId, insertError);
      continue;
    }

    totalScheduled++;
  }

  if (totalScheduled > 0 || totalFailed > 0) {
    console.log(`[meal-prep-reminders] Scheduled ${totalScheduled}, skipped ${totalSkipped} (already queued), failed ${totalFailed}`);
  }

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
