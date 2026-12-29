import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/server";
import { syncIcsCalendar, IcsSyncResult } from "@/lib/ics-sync";
import type { PersonMappingRule, PersonNameCandidate } from "@/lib/calendar-person-matcher";
import { familyMappingRules, familyMembers } from "@/lib/google-sync-person";
import { familyCalendarSyncFutureDays } from "@/lib/calendar-sync-range-server";
import type { CalendarSyncRangeDays } from "@/lib/calendar-sync-range";
import { requireCronAuth } from "@/lib/cron-auth";
import { FAMILY_SETTINGS_UNREADABLE } from "@/lib/ics-failure";
import { recordJobRun } from "@/lib/job-runs";
import { jsonObject } from "@/lib/db/json";

// Force Node.js runtime + dynamic — node-ical (transitive: http, https,
// fs) is Node-only and Next's static page-data collector fails to bundle
// it for prerender without these directives.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST: sync all ICS-backed calendars across all families. Auth via
// CRON_SECRET. The user-triggered single-family equivalent lives at
// /api/calendar/sync-ics (different auth, same per-calendar work via
// the shared `syncIcsCalendar` helper in lib/ics-sync.ts).
export async function POST(request: NextRequest) {
  const denied = await requireCronAuth(request);
  if (denied) return denied;
  return recordJobRun("sync-ics", () => run());
}

async function run(): Promise<Response> {
  console.log("[sync-ics] Starting cross-family ICS sync");

  const db = createAdminClient();


  const { data: icsCalendars, error } = await db
    .from("calendars")
    .select("id, family_id, ics_url, ics_etag, person_id")
    .not("ics_url", "is", null);

  if (error) {
    console.error("[sync-ics] Error fetching ICS calendars:", error);
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  if (!icsCalendars || icsCalendars.length === 0) {
    console.log("[sync-ics] No ICS calendars configured");
    return NextResponse.json({
      processed: 0,
      succeeded: 0,
      failed: 0,
      message: "No ICS calendars configured",
      timestamp: new Date().toISOString(),
    });
  }

  console.log(`[sync-ics] Found ${icsCalendars.length} ICS calendar(s)`);

  // Mapping rules and the sync range, per family (same convention as the
  // user-triggered path — mapping rules are pulled from the google_calendar
  // settings key; the sync range from calendar_sync_range, see
  // lib/calendar-sync-range.ts). One lookup per family, not per calendar.
  const familyIds = [...new Set(icsCalendars.map((c: { family_id: string }) => c.family_id))] as string[];
  const mappingRulesByFamily = new Map<string, PersonMappingRule[]>();
  const peopleByFamily = new Map<string, PersonNameCandidate[]>();
  const futureDaysByFamily = new Map<string, CalendarSyncRangeDays>();

  const unreadable = new Set<string>();

  for (const familyId of familyIds) {
    try {
      mappingRulesByFamily.set(familyId, await familyMappingRules(db, familyId));
      peopleByFamily.set(familyId, await familyMembers(db, familyId));
      futureDaysByFamily.set(familyId, await familyCalendarSyncFutureDays(familyId, db));
    } catch (err) {
      // This family's feeds wait for the next run; the others go on.
      console.error(`[sync-ics] Family ${familyId}: ${(err as { message?: string })?.message ?? err}`);
      unreadable.add(familyId);
      await db
        .from("calendars")
        .update({ ics_last_error: FAMILY_SETTINGS_UNREADABLE })
        .eq("family_id", familyId)
        .not("ics_url", "is", null);
    }
  }

  const results = await Promise.allSettled(
    icsCalendars.map(
      async (cal: {
        id: string;
        family_id: string;
        ics_url: string;
        ics_etag: string | null;
        person_id: string | null;
      }): Promise<IcsSyncResult> =>
        unreadable.has(cal.family_id)
          ? { calendarId: cal.id, success: false, error: FAMILY_SETTINGS_UNREADABLE }
          : syncIcsCalendar(
              cal.id,
              cal.ics_url,
              cal.ics_etag,
              cal.person_id,
              mappingRulesByFamily.get(cal.family_id) ?? [],
              futureDaysByFamily.get(cal.family_id),
              peopleByFamily.get(cal.family_id) ?? [],
            ),
    ),
  );

  const succeeded = results.filter(
    (r): r is PromiseFulfilledResult<IcsSyncResult> => r.status === "fulfilled" && r.value.success,
  ).length;
  const failed = results.length - succeeded;

  results.forEach((result, index) => {
    const calId = icsCalendars[index].id;
    if (result.status === "rejected") {
      console.error(`[sync-ics] Calendar ${calId}: rejected — ${result.reason}`);
    } else if (!result.value.success) {
      console.error(`[sync-ics] Calendar ${calId}: failed — ${result.value.error}`);
    }
  });

  console.log(`[sync-ics] Done: ${succeeded} succeeded, ${failed} failed`);

  return NextResponse.json({
    processed: icsCalendars.length,
    succeeded,
    failed,
    timestamp: new Date().toISOString(),
  });
}
