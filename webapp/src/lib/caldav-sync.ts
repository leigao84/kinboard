import { createAdminClient } from "@/lib/db/server";
import {
  createCaldavClient,
  fetchCaldavCtag,
  fetchCaldavEvents,
  CaldavAuthError,
  type CaldavEvent,
} from "@/lib/caldav-client";
import { caldavExternalId, CALDAV_ID_PREFIX, rowIdForCaldavEvent } from "@/lib/caldav-serialize";
import { sendUnsentCaldavEvents } from "@/lib/caldav-unsent";
import { keepSent, mergeChangesRow, mergeUnsent, mergedRow, type SentFields } from "@/lib/event-unsent";
import { familyTimeZone } from "@/lib/family-time";
import { getCaldavCredentials } from "@/lib/caldav-credentials";
import { matchPersonForEvent, PersonMappingRule, type PersonNameCandidate } from "@/lib/calendar-person-matcher";
import { familyMappingRules, familyMembers } from "@/lib/google-sync-person";
import { icsSyncWindow } from "@/lib/ics-fetcher";
import {
  DEFAULT_CALENDAR_SYNC_RANGE_DAYS,
  type CalendarSyncRangeDays,
} from "@/lib/calendar-sync-range";
import { familyCalendarSyncFutureDays } from "@/lib/calendar-sync-range-server";
import { eventRowChanged, insertEvents, readStoredEvents } from "@/lib/event-sync-write";
import { afterFullRead, caldavCtagUnchanged, lastFullReadOf, type FullReadState } from "@/lib/calendar-full-read";
import { afterHistoryRead, firstReadFrom, historyDue, limitFirstRead, reconcilePast, type HistoryState } from "@/lib/calendar-history";
import type { TableInsert, TableUpdate } from "@/types/database";
import { EVENTS_NOT_SAVED, FAMILY_SETTINGS_UNREADABLE } from "@/lib/ics-failure";

/**
 * Per-calendar CalDAV sync. Shared by:
 *   - /api/cron/sync-caldav      — fan-out across every CalDAV calendar
 *     in every family, on the same 30-minute cadence as the ICS job
 *   - /api/calendar/sync-caldav  — user-triggered "Sync now" for one
 *     family, from the /settings/caldav button
 *
 * Structurally a twin of lib/ics-sync.ts, for the same reason that file
 * exists: two entry points with different auth must not grow two
 * different notions of what a sync does to the events table.
 *
 * Direction of travel: server → Tiedenwerk. Writes go the other way through
 * /api/caldav/events at the moment the user edits. One that did not arrive
 * is noted on the event (lib/event-unsent.ts): it is sent here first, and not
 * overwritten with the server's old version while it cannot be.
 */

type EventRow = TableInsert<"events"> & { google_event_id: string };

/** Only for the columns a row of this sync has. */
const ANY_EVENT: CaldavEvent = { uid: "", title: "", description: null, location: null, start_at: "", end_at: "", all_day: false, href: "", etag: null };

export interface CaldavSyncResult {
  calendarId: string;
  success: boolean;
  synced?: number;
  created?: number;
  updated?: number;
  deleted?: number;
  notModified?: boolean;
  error?: string;
}

/** The FullReadState columns absent or null force a full fetch. */
export interface CaldavCalendarRow extends FullReadState, HistoryState {
  id: string;
  family_id: string;
  caldav_url: string;
  caldav_server_url: string | null;
  caldav_ctag: string | null;
  person_id: string | null;
  caldav_read_only?: boolean | null;
}

export async function syncCaldavCalendar(
  calendar: CaldavCalendarRow,
  mappingRules: PersonMappingRule[],
  futureDays: CalendarSyncRangeDays = DEFAULT_CALENDAR_SYNC_RANGE_DAYS,
  people: PersonNameCandidate[] = [],
): Promise<CaldavSyncResult> {
  const db = createAdminClient();
  const calendarId = calendar.id;
  const now = new Date().toISOString();

  const fail = async (message: string): Promise<CaldavSyncResult> => {
    console.error(`[caldav-sync] Calendar ${calendarId}: ${message}`);
    // Persisted so the settings UI can explain a stale calendar. Expired
    // app passwords are the common case and are otherwise invisible —
    // the calendar just quietly stops updating.
    await db
      .from("calendars")
      .update({ caldav_last_error: message })
      .eq("id", calendarId);
    return { calendarId, success: false, error: message };
  };

  const credentials = await getCaldavCredentials(calendar.family_id, calendarId);
  if (!credentials) {
    return fail("No stored credentials for this calendar — reconnect it in settings");
  }

  const connect = () =>
    createCaldavClient({
      serverUrl: calendar.caldav_server_url ?? calendar.caldav_url,
      username: credentials.username,
      password: credentials.password,
    });
  let client;
  try {
    client = await connect();
  } catch (err) {
    return fail(
      err instanceof CaldavAuthError
        ? err.message
        : `Connection failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // Before anything is read: what was changed here goes first. Sending it
  // changes the CTag, so the calendar is then read in full.
  let justSent: SentFields = new Map();
  if (!calendar.caldav_read_only) {
    try {
      const address = { caldavUrl: calendar.caldav_url, serverUrl: calendar.caldav_server_url ?? calendar.caldav_url };
      justSent = await sendUnsentCaldavEvents({ db, client, address, timeZone: await familyTimeZone(calendar.family_id, db) }, calendarId);
    } catch (err) {
      // They stay noted for the next run; reading goes on.
      console.error(`[caldav-sync] Calendar ${calendarId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Cheap change check before the expensive REPORT — the CalDAV analogue
  // of the ICS path's conditional GET. A server that doesn't publish a
  // CTag returns null, which never equals the stored value, so those
  // calendars simply always do the full fetch. Trusted only for a week
  // after the last full fetch (lib/calendar-full-read.ts): the CTag says
  // whether the calendar changed, not whether the sync window moved, so a
  // calendar nobody edits would otherwise keep the rows of the day it was
  // last edited, and repeating events would run out.
  let ctag: string | null = null;
  try {
    ctag = await fetchCaldavCtag(client, calendar.caldav_url);
  } catch (err) {
    // Not fatal: a missing or unreadable CTag costs efficiency, not
    // correctness. Fall through to the full fetch.
    console.warn(
      `[caldav-sync] Calendar ${calendarId}: CTag probe failed, doing full sync — ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }

  // A calendar whose past was never read is read in full, changed or not.
  const readPast = historyDue(calendar);
  if (!readPast && caldavCtagUnchanged(calendar.caldav_ctag, ctag, lastFullReadOf(calendar, futureDays), Date.now())) {
    // Events the last full fetch could not save are still missing.
    await db
      .from("calendars")
      .update(calendar.sync_write_failures ? { caldav_last_error: EVENTS_NOT_SAVED } : { last_synced_at: now, caldav_last_error: null })
      .eq("id", calendarId);
    console.log(`[caldav-sync] Calendar ${calendarId}: CTag unchanged`);
    return {
      calendarId,
      success: true,
      notModified: true,
      synced: 0,
      created: 0,
      updated: 0,
      deleted: 0,
    };
  }

  const window = icsSyncWindow(new Date(), futureDays);
  let read;
  try {
    read = await fetchCaldavEvents(client, calendar.caldav_url, window);
  } catch (err) {
    return fail(
      err instanceof CaldavAuthError
        ? err.message
        : `Fetch failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // The year before the window, once, and asked for on its own: a server that
  // does not manage it still gives what is ahead. A connection of its own too,
  // because a connection's time limit is for all of its requests together.
  let first: { events: CaldavEvent[]; from: Date } | null = null;
  if (readPast) {
    try {
      const from = firstReadFrom(new Date());
      first = limitFirstRead((await fetchCaldavEvents(await connect(), calendar.caldav_url, { start: from, end: window.start })).events, from);
    } catch (err) {
      console.warn(`[caldav-sync] Calendar ${calendarId}: the past could not be read — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  let created = 0;
  let updated = 0;
  let deleted = 0;
  // The client returns errors instead of throwing. Each one is an event the
  // board does not show as the calendar has it.
  let notSaved = 0;
  const failed = (error: { message: string } | null): boolean => {
    if (!error) return false;
    if (notSaved++ === 0) console.error(`[caldav-sync] Calendar ${calendarId}: could not save an event: ${error.message}`);
    return true;
  };

  const toRow = (ev: CaldavEvent): EventRow => {
    const externalId = caldavExternalId(ev.uid);

    let personId: string | null = calendar.person_id;
    if (!personId) {
      personId = matchPersonForEvent(ev.title, mappingRules, people) ?? null;
    }

    return {
      calendar_id: calendarId,
      google_event_id: externalId,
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
      caldav_href: ev.href,
      caldav_etag: ev.etag,
      updated_at: now,
    };
  };
  // By source id, so an id the feed lists twice is one row.
  const rows = new Map<string, EventRow>([...(first?.events ?? []), ...read.events].map((ev) => [caldavExternalId(ev.uid), toRow(ev)]));

  // Without them there is nothing to compare with: no event is written or deleted this run.
  const stored = await readStoredEvents(db, calendarId, [toRow(ANY_EVENT)]).catch((err: Error) => {
    failed(err);
    return null;
  });

  // Only what came from the server, so an event added here that has no id
  // there yet is never collateral damage.
  const fromServer = [...(stored?.bySourceId ?? [])].filter(([id]) => id.startsWith(CALDAV_ID_PREFIX));
  const uidOf = (sourceId: string) => sourceId.slice(CALDAV_ID_PREFIX.length);
  const { past, gone } = reconcilePast({
    missing: new Map(fromServer.filter(([id]) => !rows.has(id)).map(([id, row]) => [uidOf(id), row])),
    read: rows.values(),
    feed: read.feed,
    windowStart: window.start,
    now: new Date(now),
  });
  for (const ev of past) if (!rows.has(caldavExternalId(ev.uid))) rows.set(caldavExternalId(ev.uid), toRow(ev));

  const added: EventRow[] = [];

  for (const [sourceId, listed] of stored ? rows : []) {
    // Created from a row here whose link is still missing, because the
    // server's answer was lost: that row is this event, not a second copy.
    const madeFromRow = stored!.byId.get(rowIdForCaldavEvent(sourceId) ?? "");
    const existing =
      stored!.bySourceId.get(sourceId) ?? (madeFromRow && !madeFromRow.google_event_id ? madeFromRow : undefined);
    const eventData = existing ? keepSent(existing, listed, justSent.get(existing.id)) : listed;
    if (existing?.unsent_at) {
      // Changed here and not sent: only what was not changed here is taken over.
      const change = mergeUnsent(existing, { ...eventData, person_id: undefined });
      const merged = mergedRow(existing, eventData, change, now);
      if (mergeChangesRow(existing, merged, change)) {
        const { error } = await db.from("events").update(merged as TableUpdate<"events">).eq("id", existing.id).eq("unsent_at", existing.unsent_at);
        if (!failed(error)) updated++;
      }
    } else if (existing && !eventRowChanged(existing, eventData)) {
      // Identical: nothing written, nothing for open screens to refetch.
    } else if (existing) {
      const { error } = await db.from("events").update(eventData).eq("id", existing.id)
        // Not one changed on a screen since it was read above.
        .is("unsent_at", null);
      if (!failed(error)) updated++;
    } else {
      added.push(listed);
    }
  }
  created = await insertEvents(db, added, failed);

  // Deleted on the server. What is merely older than the window stays
  // (lib/calendar-history.ts), and so does a change that was never sent: that
  // one says so.
  for (const [sourceId, row] of fromServer) {
    if (gone.has(uidOf(sourceId)) && !row.unsent_at && !justSent.has(row.id)) {
      const { error } = await db.from("events").delete().eq("id", row.id).is("unsent_at", null);
      if (!failed(error)) deleted++;
    }
  }

  const { error: recordError } = await db
    .from("calendars")
    .update({
      caldav_ctag: ctag,
      caldav_last_error: notSaved > 0 ? EVENTS_NOT_SAVED : null,
      ...afterFullRead(notSaved, calendar.sync_write_failures, futureDays, now),
      ...afterHistoryRead(calendar, first && notSaved === 0 ? first.from : null, window.start),
    })
    .eq("id", calendarId);
  failed(recordError);

  console.log(
    `[caldav-sync] Calendar ${calendarId}: synced=${rows.size}, created=${created}, updated=${updated}, deleted=${deleted}, not saved=${notSaved}`,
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

const CALDAV_COLUMNS =
  "id, family_id, caldav_url, caldav_server_url, caldav_ctag, caldav_read_only, person_id, last_full_sync_at, last_full_sync_range_days, sync_write_failures, history_from, history_reads_left, history_full_sync_at";

/** Per-family mapping rules (see familyMappingRules). Throws on a database error. */
export async function getMappingRules(familyId: string): Promise<PersonMappingRule[]> {
  return familyMappingRules(createAdminClient(), familyId);
}

/**
 * The family's people, for the title name-matching fallback the matcher
 * applies when no mapping rule matches (see getMappingRules above for
 * why the two are loaded side by side).
 */
export async function getFamilyPeople(familyId: string): Promise<PersonNameCandidate[]> {
  return familyMembers(createAdminClient(), familyId);
}

/** Sync every CalDAV calendar belonging to one family. */
export async function syncFamilyCaldavCalendars(familyId: string) {
  const db = createAdminClient();

  const { data: calendars, error } = await db
    .from("calendars")
    .select(CALDAV_COLUMNS)
    .eq("family_id", familyId)
    .not("caldav_url", "is", null);

  if (error) {
    throw new Error(`Database error: ${error.message ?? "unknown"}`);
  }

  if (!calendars || calendars.length === 0) {
    return { processed: 0, succeeded: 0, failed: 0, results: [] as CaldavSyncResult[] };
  }

  const mappingRules = await getMappingRules(familyId);
  const people = await getFamilyPeople(familyId);
  const futureDays = await familyCalendarSyncFutureDays(familyId, db);

  return summarize(
    calendars as CaldavCalendarRow[],
    await Promise.allSettled(
      // Pressed while events are missing: without the CTag the calendar is
      // read in full, however often that failed before.
      (calendars as CaldavCalendarRow[])
        .map((cal) => (cal.sync_write_failures ? { ...cal, caldav_ctag: null } : cal))
        .map((cal) => syncCaldavCalendar(cal, mappingRules, futureDays, people)),
    ),
  );
}

/** Sync every CalDAV calendar across every family — the cron entry point. */
export async function syncAllCaldavCalendars() {
  const db = createAdminClient();

  const { data: calendars, error } = await db
    .from("calendars")
    .select(CALDAV_COLUMNS)
    .not("caldav_url", "is", null);

  if (error) {
    throw new Error(`Database error: ${error.message ?? "unknown"}`);
  }

  if (!calendars || calendars.length === 0) {
    return { processed: 0, succeeded: 0, failed: 0, results: [] as CaldavSyncResult[] };
  }

  const rows = calendars as CaldavCalendarRow[];

  // One settings lookup per family, not per calendar — a family with six
  // Nextcloud calendars would otherwise re-read the same row six times.
  const rulesByFamily = new Map<string, PersonMappingRule[]>();
  const peopleByFamily = new Map<string, PersonNameCandidate[]>();
  const futureDaysByFamily = new Map<string, CalendarSyncRangeDays>();
  const unreadable = new Set<string>();
  for (const familyId of new Set(rows.map((c) => c.family_id))) {
    try {
      rulesByFamily.set(familyId, await getMappingRules(familyId));
      peopleByFamily.set(familyId, await getFamilyPeople(familyId));
      futureDaysByFamily.set(familyId, await familyCalendarSyncFutureDays(familyId, db));
    } catch (err) {
      // This family's calendars wait for the next run; the others go on.
      console.error(`[caldav-sync] Family ${familyId}: ${(err as { message?: string })?.message ?? err}`);
      unreadable.add(familyId);
      await db
        .from("calendars")
        .update({ caldav_last_error: FAMILY_SETTINGS_UNREADABLE })
        .eq("family_id", familyId)
        .not("caldav_url", "is", null);
    }
  }

  return summarize(
    rows,
    await Promise.allSettled(
      rows.map(async (cal): Promise<CaldavSyncResult> =>
        unreadable.has(cal.family_id)
          ? { calendarId: cal.id, success: false, error: FAMILY_SETTINGS_UNREADABLE }
          : syncCaldavCalendar(
              cal,
              rulesByFamily.get(cal.family_id) ?? [],
              futureDaysByFamily.get(cal.family_id),
              peopleByFamily.get(cal.family_id) ?? [],
            ),
      ),
    ),
  );
}

function summarize(
  calendars: CaldavCalendarRow[],
  settled: PromiseSettledResult<CaldavSyncResult>[],
) {
  const results = settled.map((r, i) =>
    r.status === "fulfilled"
      ? r.value
      : ({
          calendarId: calendars[i]?.id ?? "unknown",
          success: false,
          error: String(r.reason),
        } as CaldavSyncResult),
  );

  const succeeded = results.filter((r) => r.success).length;

  return {
    processed: results.length,
    succeeded,
    failed: results.length - succeeded,
    results,
  };
}
