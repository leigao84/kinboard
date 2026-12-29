import { createAdminClient } from "@/lib/db/server";
import { fetchIcsCalendar, ICS_WINDOW_FUTURE_DAYS } from "@/lib/ics-fetcher";
import { matchPersonForEvent, PersonMappingRule, type PersonNameCandidate } from "@/lib/calendar-person-matcher";
import { familyMappingRules, familyMembers } from "@/lib/google-sync-person";
import { familyCalendarSyncFutureDays } from "@/lib/calendar-sync-range-server";
import { eventRowChanged, syncedColumns } from "@/lib/event-sync-write";
import { afterFullRead, icsConditionalEtag, lastFullReadOf, type FullReadState } from "@/lib/calendar-full-read";
import { EVENTS_NOT_SAVED, icsFailureReason } from "@/lib/ics-failure";

/**
 * Per-calendar ICS sync helper. Shared by:
 *   - /api/cron/sync-ics  — fan-out across all ICS-backed calendars
 *     in all families on a 30-min schedule
 *   - /api/calendar/sync-ics  — user-triggered "Sync now" for a single
 *     family, called from the /settings/ics manual-sync button
 *
 * The two endpoints are intentionally separate (cron auth via
 * CRON_SECRET vs family-scoped via family_id body) but share this
 * function so the upsert/delete behaviour can't drift.
 */

export interface IcsSyncResult {
  calendarId: string;
  success: boolean;
  synced?: number;
  created?: number;
  updated?: number;
  deleted?: number;
  notModified?: boolean;
  error?: string;
}

/** What is on record about the last full parse. Only a full parse writes it, never a 304. */
async function fullReadState(
  db: any,
  calendarId: string,
): Promise<FullReadState | null> {
  const { data } = await db
    .from("calendars")
    .select("last_full_sync_at, last_full_sync_range_days, sync_write_failures")
    .eq("id", calendarId)
    .maybeSingle();
  return data ?? null;
}

export async function syncIcsCalendar(
  calendarId: string,
  icsUrl: string,
  previousEtag: string | null,
  calendarPersonId: string | null,
  mappingRules: PersonMappingRule[],
  futureDays: number = ICS_WINDOW_FUTURE_DAYS,
  people: PersonNameCandidate[] = [],
): Promise<IcsSyncResult> {
  const db = createAdminClient();

  // Honour the stored ETag only if we've re-parsed this feed recently.
  //
  // The sync window is relative to now (see icsSyncWindow), but a
  // conditional GET is keyed on content. A feed that never changes —
  // school holidays, a club fixture list, a shared calendar set up once —
  // answers 304 forever, so the window advances past events we never
  // parsed and the far end of the calendar goes quietly empty. A full
  // re-read every so often fills it in, and still leaves the ETag doing
  // its job the rest of the time. The age is the last *full* read's
  // (lib/calendar-full-read.ts): measured from last_synced_at, which the
  // 304 branch below bumps, it never got old enough to matter.
  // A full read over another range than the family has now does not count.
  const state = await fullReadState(db, calendarId);
  const effectiveEtag = icsConditionalEtag(
    previousEtag,
    lastFullReadOf(state, futureDays),
    Date.now(),
  );

  let fetchResult;
  try {
    fetchResult = await fetchIcsCalendar(icsUrl, effectiveEtag, futureDays);
  } catch (err) {
    const reason = icsFailureReason(err);
    // The text about a malformed address repeats it whole; it may hold a token.
    const detail = reason === "bad_url" || !(err instanceof Error) ? "" : `: ${err.message}`;
    console.error(`[ics-sync] Fetch failed for calendar ${calendarId} (${reason})${detail}`);
    // Stored so the settings can say why the calendar stands still; the next
    // answer from the feed, a 304 included, clears it.
    await db.from("calendars").update({ ics_last_error: reason }).eq("id", calendarId);
    return { calendarId, success: false, error: reason };
  }

  const now = new Date().toISOString();

  if (fetchResult.notModified) {
    // Server returned 304 — no parse needed, just bump last_synced_at.
    // Not last_full_sync_at: nothing was parsed, so the window did not move.
    // Events the last full read could not save are still missing.
    await db
      .from("calendars")
      .update(state?.sync_write_failures ? { ics_last_error: EVENTS_NOT_SAVED } : { last_synced_at: now, ics_last_error: null })
      .eq("id", calendarId);
    console.log(`[ics-sync] Calendar ${calendarId}: 304 Not Modified`);
    return { calendarId, success: true, notModified: true, synced: 0, created: 0, updated: 0, deleted: 0 };
  }

  const { events } = fetchResult;
  const freshUids = new Set(events.map((e) => `ics:${e.uid}`));

  let created = 0;
  let updated = 0;
  let deleted = 0;
  // The client returns errors instead of throwing. Each one is an event the
  // board does not show as the calendar has it.
  let notSaved = 0;
  const failed = (error: { message: string } | null): boolean => {
    if (!error) return false;
    if (notSaved++ === 0) console.error(`[ics-sync] Calendar ${calendarId}: could not save an event: ${error.message}`);
    return true;
  };

  for (const ev of events) {
    const googleEventId = `ics:${ev.uid}`;

    let personId: string | null = calendarPersonId;
    if (!personId) {
      personId = matchPersonForEvent(ev.title, mappingRules, people) ?? null;
    }

    const eventData = {
      calendar_id: calendarId,
      google_event_id: googleEventId,
      title: ev.title,
      description: ev.description,
      location: ev.location,
      start_at: ev.start_at,
      end_at: ev.end_at,
      all_day: ev.all_day,
      // The feed's own dates (#733); the database sets the timestamps from them.
      starts_on: ev.starts_on ?? null,
      ends_on: ev.ends_on ?? null,
      person_id: personId,
      updated_at: now,
    };


    const { data: found, error: lookupError } = await db
      .from("events")
      .select(syncedColumns(eventData))
      .eq("calendar_id", calendarId)
      .eq("google_event_id", googleEventId)
      // maybeSingle, not single: `.single()` errors when more than one
      // row matches as well as when none does, and both surfaced as null
      // — so an existing duplicate sent this down the insert path and
      // added another one on every sync.
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (failed(lookupError)) continue;
    // syncedColumns() picks the columns at run time, which a typed select
    // cannot parse: the row holds those columns, id among them.
    const existing = found as unknown as ({ id: string } & Record<string, unknown>) | null;

    if (existing && !eventRowChanged(existing, eventData)) {
      // Identical: nothing written, nothing for open screens to refetch.
    } else if (existing) {
      const { error } = await db.from("events").update(eventData).eq("id", existing.id);
      if (!failed(error)) updated++;
    } else {
      const { error } = await db.from("events").insert(eventData);
      // 23505: another run stored it between the lookup and here.
      if (error?.code !== "23505" && !failed(error)) created++;
    }
  }

  // Delete events present in the previous fetch but not the current one

  const { data: existingIcsEvents, error: listError } = await db
    .from("events")
    .select("id, google_event_id")
    .eq("calendar_id", calendarId)
    .like("google_event_id", "ics:%");
  failed(listError);

  for (const row of existingIcsEvents ?? []) {
    // The prefix filter only returns rows that have an external id.
    if (!freshUids.has(row.google_event_id!)) {
      const { error } = await db.from("events").delete().eq("id", row.id);
      if (!failed(error)) deleted++;
    }
  }

  // The new ETag, and that this was a full read -- unless events are missing
  // and the next run is to read in full again.
  const { error: recordError } = await db
    .from("calendars")
    .update({
      ics_etag: fetchResult.etag,
      ics_last_error: notSaved > 0 ? EVENTS_NOT_SAVED : null,
      ...afterFullRead(notSaved, state?.sync_write_failures, futureDays, now),
    })
    .eq("id", calendarId);
  failed(recordError);

  console.log(
    `[ics-sync] Calendar ${calendarId}: synced=${events.length}, created=${created}, updated=${updated}, deleted=${deleted}, not saved=${notSaved}`,
  );

  return {
    calendarId,
    success: notSaved === 0,
    synced: events.length,
    created,
    updated,
    deleted,
    ...(notSaved > 0 ? { error: EVENTS_NOT_SAVED } : {}),
  };
}

/**
 * Sync every ICS-backed calendar for a single family. The shape mirrors
 * the cron's per-family iteration but bounded to one family — used by
 * the user-triggered "Sync now" button on /settings/ics.
 */
export async function syncFamilyIcsCalendars(familyId: string) {
  const db = createAdminClient();


  const { data: icsCalendars, error } = await db
    .from("calendars")
    .select("id, family_id, ics_url, ics_etag, person_id, sync_write_failures")
    .eq("family_id", familyId)
    .not("ics_url", "is", null);

  if (error) {
    throw new Error(`Database error: ${error.message ?? "unknown"}`);
  }

  if (!icsCalendars || icsCalendars.length === 0) {
    return {
      processed: 0,
      succeeded: 0,
      failed: 0,
      results: [] as IcsSyncResult[],
    };
  }

  const mappingRules = await familyMappingRules(db, familyId);
  const people = await familyMembers(db, familyId);
  const futureDays = await familyCalendarSyncFutureDays(familyId, db);

  const results = await Promise.allSettled(
    // Pressed while events are missing: without the ETag the feed is read in
    // full, however often that failed before.
    icsCalendars.map((cal) => (cal.sync_write_failures ? { ...cal, ics_etag: null } : cal)).map(
      (cal: {
        id: string;
        ics_url: string;
        ics_etag: string | null;
        person_id: string | null;
      }) =>
        syncIcsCalendar(cal.id, cal.ics_url, cal.ics_etag, cal.person_id, mappingRules, futureDays, people),
    ),
  );

  const succeeded = results.filter(
    (r): r is PromiseFulfilledResult<IcsSyncResult> => r.status === "fulfilled" && r.value.success,
  ).length;
  const failed = results.length - succeeded;

  return {
    processed: icsCalendars.length,
    succeeded,
    failed,
    results: results.map((r) =>
      r.status === "fulfilled"
        ? r.value
        : ({ calendarId: "unknown", success: false, error: String(r.reason) } as IcsSyncResult),
    ),
  };
}
