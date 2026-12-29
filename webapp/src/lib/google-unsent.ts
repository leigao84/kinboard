import type { DbClient } from "@/lib/db/postgrest";
import type { calendar_v3 } from "@/lib/google-apis";
import {
  createGoogleEvent,
  googleEventFromRow,
  googleEventValues,
  linkGoogleEvent,
  type GoogleEventsWriter,
} from "@/lib/google-event-create";
import { forPatch } from "@/lib/google-event-times";
import { familyPersonOnGoogle, googlePersonProperty } from "@/lib/google-sync-person";
import { titleForProvider } from "@/lib/untitled-event";
import {
  columnsOf,
  listUnsentEvents,
  markNotSent,
  markSent,
  mergeUnsent,
  mergedRow,
  sentValues,
  UNSENT_FIELDS,
  type SendResult,
  type SentFields,
  type UnsentError,
  type UnsentEvent,
  type UnsentField,
} from "@/lib/event-unsent";

/**
 * Sending a change that is noted as unsent (lib/event-unsent.ts) to Google:
 * right after it was made (/api/google/events) and again by every sync,
 * before it reads the calendar.
 *
 * The event is read from Google first, so a field changed there since is seen
 * and not overwritten, and only the fields changed here are sent.
 */

/** The Google calls sending makes; `google.calendar({ version: "v3" }).events` satisfies it. */
export interface GoogleEventsSender extends GoogleEventsWriter {
  get(params: { calendarId: string; eventId: string }): Promise<{ data: calendar_v3.Schema$Event }>;
}

export interface GoogleTarget {
  db: unknown;
  events: GoogleEventsSender;
  googleCalendarId: string;
  timeZone: string;
  /** Ids of the family's people (familyPersonIds): anyone else named on Google counts as nobody. */
  familyPeople: ReadonlySet<string>;
}

function status(error: unknown): number | undefined {
  const e = error as { code?: unknown; status?: unknown; response?: { status?: unknown } } | null;
  return [e?.response?.status, e?.status, e?.code].map(Number).find((n) => n >= 100 && n < 600);
}

/** Google answers 403 for "too many requests" as well as for "not allowed". */
function isRateLimit(error: unknown): boolean {
  const e = error as { errors?: unknown; response?: { data?: { error?: { errors?: unknown } } } } | null;
  const reasons = [e?.errors, e?.response?.data?.error?.errors].flatMap((list) => (Array.isArray(list) ? list : []));
  return reasons.some((r) => /limit|quota/i.test(String((r as { reason?: unknown })?.reason ?? "")));
}

/** Why Google will never take it, or null when the next try may work. */
export function googleRefusal(error: unknown): UnsentError | null {
  const code = status(error);
  if (code === 400) return "refused";
  if (code === 403) return isRateLimit(error) ? null : "refused";
  return null;
}

function patchFor(row: UnsentEvent, fields: readonly UnsentField[], timeZone: string): calendar_v3.Schema$Event {
  const whole = googleEventFromRow({ ...row, starts_on: row.starts_on ?? null, ends_on: row.ends_on ?? null, person_id: row.person_id ?? null }, timeZone);
  const body: calendar_v3.Schema$Event = {};
  if (fields.includes("title")) body.summary = titleForProvider(row.title);
  // "" and not left out: a cleared field is cleared there too.
  if (fields.includes("description")) body.description = row.description ?? "";
  if (fields.includes("location")) body.location = row.location ?? "";
  if (fields.includes("times")) {
    body.start = forPatch(whole.start);
    body.end = forPatch(whole.end);
  }
  if (fields.includes("person_id")) body.extendedProperties = googlePersonProperty(row.person_id ?? null);
  return body;
}

/** Send one event's change. Never throws. */
export async function sendUnsentGoogleEvent(target: GoogleTarget, row: UnsentEvent): Promise<SendResult> {
  const { events, googleCalendarId, timeZone, familyPeople } = target;
  const db = target.db as DbClient;
  const never = async (reason: UnsentError): Promise<SendResult> => {
    await markNotSent(db, row, reason);
    return { status: "never", reason };
  };
  try {
    if (!row.google_event_id) {
      const id = await createGoogleEvent(events, googleCalendarId, row.id, googleEventFromRow(row as never, timeZone));
      if (!id) throw new Error("Google returned no event id");
      await linkGoogleEvent(db, row, id);
      await markSent(db, row, sentValues({ ...row }));
      return { status: "sent", fields: [...UNSENT_FIELDS], overruled: [] };
    }

    const eventId = row.google_event_id;
    let current: calendar_v3.Schema$Event;
    try {
      ({ data: current } = await events.get({ calendarId: googleCalendarId, eventId }));
    } catch (error) {
      if ([404, 410].includes(status(error) ?? 0)) return await never("gone");
      throw error;
    }
    if (current.status === "cancelled") return await never("gone");
    const remote = googleEventValues(current, timeZone);
    if (!remote) throw new Error("the event on Google has no time");

    const person = familyPersonOnGoogle(current.extendedProperties?.private?.person_id, familyPeople);
    const change = mergeUnsent({ ...row }, { ...remote, person_id: person });
    if (change.overruled.length > 0) {
      // Whose version won is written first: once the rest is sent, the note is gone.
      const { left, overruled } = change;
      const now = new Date().toISOString();
      // The person not: the sync knows whose it is.
      const theirs = Object.assign({}, ...overruled.filter((f) => f !== "person_id").map((f) => columnsOf(f, remote)));
      const { data, error } = await db
        .from("events")
        .update({ ...mergedRow({ ...row }, theirs, { left, here: {}, overruled }, now), updated_at: now })
        .eq("id", row.id)
        .eq("unsent_at", row.unsent_at!)
        .select("id");
      if (error) throw new Error(error.message);
      if ((data ?? []).length === 0) return { status: "changed" };
    }
    if (change.left.length > 0) {
      await events.patch({ calendarId: googleCalendarId, eventId, requestBody: patchFor(row, change.left, timeZone) });
    }
    if (change.left.length > 0 || change.overruled.length === 0) await markSent(db, row, sentValues({ ...row }, change.left));
    return { status: "sent", fields: change.left, overruled: change.overruled };
  } catch (error) {
    const reason = googleRefusal(error);
    if (reason) return never(reason);
    await markNotSent(db, row, null);
    return { status: "later", error };
  }
}

/**
 * Send what a calendar still has unsent. Stops at the first failure that may
 * pass, which is usually Google being out of reach. Returns what was sent, by
 * event: a list read right after may not show it yet.
 */
export async function sendUnsentGoogleEvents(target: GoogleTarget, calendarId: string, logTag: string): Promise<SentFields> {
  const sent: SentFields = new Map();
  for (const row of await listUnsentEvents(target.db, calendarId)) {
    const result = await sendUnsentGoogleEvent(target, row);
    if (result.status === "sent") sent.set(row.id, result.fields);
    if (result.status === "never") console.warn(`[${logTag}] Event ${row.id} cannot be sent to Google: ${result.reason}`);
    if (result.status === "later") {
      console.warn(`[${logTag}] Event ${row.id} not sent to Google yet:`, (result.error as Error)?.message ?? result.error);
      break;
    }
  }
  return sent;
}
