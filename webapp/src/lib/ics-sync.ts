import { createAdminClient } from "@/lib/db/server";
import { fetchIcsCalendar, icsSyncWindow, ICS_WINDOW_FUTURE_DAYS } from "@/lib/ics-fetcher";
import { matchPersonForEvent, PersonMappingRule, type PersonNameCandidate } from "@/lib/calendar-person-matcher";
import { familyMappingRules, familyMembers } from "@/lib/google-sync-person";
import { familyCalendarSyncFutureDays } from "@/lib/calendar-sync-range-server";
import { eventRowChanged, insertEvents, readStoredEvents } from "@/lib/event-sync-write";
import { afterFullRead, icsConditionalEtag, lastFullReadOf, type FullReadState } from "@/lib/calendar-full-read";
import { afterHistoryRead, firstReadFrom, historyDue, limitFirstRead, pastOf, reconcilePast, sharesEvents, type HistoryState } from "@/lib/calendar-history";
import type { IcsEvent } from "@/lib/ics-fetcher";
import type { TableInsert } from "@/types/database";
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

type EventRow = TableInsert<"events"> & { google_event_id: string };

const ICS_ID_PREFIX = "ics:";
/** Only for the columns a row of this sync has. */
const ANY_EVENT: IcsEvent = { uid: "", title: "", description: null, location: null, start_at: "", end_at: "", all_day: false };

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
): Promise<(FullReadState & HistoryState) | null> {
  const { data } = await db
    .from("calendars")
    .select("last_full_sync_at, last_full_sync_range_days, sync_write_failures, history_from, history_reads_left, history_full_sync_at")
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
  // A full read over another range than the family has now does not count,
  // and a calendar whose past was never read is read in full.
  const state = await fullReadState(db, calendarId);
  const readPast = historyDue(state);
  const effectiveEtag = readPast ? null : icsConditionalEtag(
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

  if (fetchResult.notModified || !fetchResult.feed) {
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

  const { feed } = fetchResult;
  // The feed is the whole calendar, so its past needs no request of its own.
  const windowStart = icsSyncWindow(new Date(now), futureDays).start;
  const first = readPast ? limitFirstRead(pastOf(feed, firstReadFrom(new Date(now)), windowStart), firstReadFrom(new Date(now))) : null;
  const events = [...(first?.events ?? []), ...fetchResult.events];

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

  const toRow = (ev: IcsEvent): EventRow => {
    const googleEventId = `${ICS_ID_PREFIX}${ev.uid}`;

    let personId: string | null = calendarPersonId;
    if (!personId) {
      personId = matchPersonForEvent(ev.title, mappingRules, people) ?? null;
    }

    return {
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
  };
  // By source id, so an id the feed lists twice is one row.
  const rows = new Map<string, EventRow>(events.map((ev) => [`${ICS_ID_PREFIX}${ev.uid}`, toRow(ev)]));

  // Without them there is nothing to compare with: no event is written or deleted this run.
  const stored = await readStoredEvents(db, calendarId, [toRow(ANY_EVENT)]).catch((err: Error) => {
    failed(err);
    return null;
  });

  // Only what came from the feed, not an event without its id.
  const fromFeed = [...(stored?.bySourceId ?? [])].filter(([id]) => id.startsWith(ICS_ID_PREFIX));
  const uidOf = (sourceId: string) => sourceId.slice(ICS_ID_PREFIX.length);
  // No past on record: a new calendar, or one whose address was changed
  // (/api/calendar/feeds). A renewed private link lists the same events, but
  // its export may still be empty: then the next answer decides.
  const undecided = readPast && feed.uids.size === 0;
  const { past, gone } = reconcilePast({
    missing: new Map(fromFeed.filter(([id]) => !rows.has(id)).map(([id, row]) => [uidOf(id), row])),
    read: rows.values(),
    feed,
    windowStart,
    now: new Date(now),
    undecided,
    replaced: readPast && !undecided && !sharesEvents(fromFeed.map(([id]) => uidOf(id)), feed),
  });
  for (const ev of past) if (!rows.has(`${ICS_ID_PREFIX}${ev.uid}`)) rows.set(`${ICS_ID_PREFIX}${ev.uid}`, toRow(ev));

  const added: EventRow[] = [];
  for (const [sourceId, eventData] of stored ? rows : []) {
    const existing = stored!.bySourceId.get(sourceId);
    if (existing && !eventRowChanged(existing, eventData)) {
      // Identical: nothing written, nothing for open screens to refetch.
    } else if (existing) {
      const { error } = await db.from("events").update(eventData).eq("id", existing.id);
      if (!failed(error)) updated++;
    } else {
      added.push(eventData);
    }
  }
  created = await insertEvents(db, added, failed);

  // Gone from the feed. What is merely older than the window stays (lib/calendar-history.ts).
  for (const [sourceId, row] of fromFeed) {
    if (gone.has(uidOf(sourceId))) {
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
      ...afterHistoryRead(state, undecided ? "undecided" : first && notSaved === 0 ? first.from : null, windowStart),
    })
    .eq("id", calendarId);
  failed(recordError);

  console.log(
    `[ics-sync] Calendar ${calendarId}: synced=${rows.size}, created=${created}, updated=${updated}, deleted=${deleted}, not saved=${notSaved}`,
  );

  return {
    calendarId,
    success: notSaved === 0,
    synced: rows.size,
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
