import type { calendar_v3 } from "@/lib/google-apis";
import { UNTITLED_EVENT } from "@/lib/untitled-event";
import { forPatch, googleAllDayRow, googleEventEnd, googleEventStart, type GoogleEventTime } from "@/lib/google-event-times";

/**
 * Creating a Tiedenwerk event on Google, so that doing it twice is harmless.
 *
 * Google lets the caller choose an event's id, so the id is the row's own.
 * A create whose answer never arrived has then still left one event there,
 * not one per attempt: the second insert is refused with 409, and the event
 * is brought up to date instead.
 */

export interface GoogleEventsWriter {
  insert(params: { calendarId: string; requestBody: calendar_v3.Schema$Event }): Promise<{ data: calendar_v3.Schema$Event }>;
  patch(params: { calendarId: string; eventId: string; requestBody: calendar_v3.Schema$Event }): Promise<unknown>;
}

export interface NewGoogleEvent {
  summary: string;
  description?: string;
  location?: string;
  start: GoogleEventTime;
  end: GoogleEventTime;
  extendedProperties?: calendar_v3.Schema$Event["extendedProperties"];
}

/** The row's UUID without dashes: Google takes 5 to 1024 characters of a-v and 0-9. */
export function googleEventIdForRow(rowId: unknown): string | null {
  if (typeof rowId !== "string") return null;
  const hex = rowId.replaceAll("-", "").toLowerCase();
  return /^[0-9a-f]{32}$/.test(hex) ? hex : null;
}

/** The row an id from `googleEventIdForRow` was made from; null for an id Google made. */
export function rowIdForGoogleEvent(eventId: string): string | null {
  const parts = /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/.exec(eventId);
  return parts && parts.slice(1).join("-");
}

/**
 * Record on the row which Google event it is. A second row holding that event
 * in the same calendar is a copy a sync made of it before the link was there:
 * it goes, or the unique index would refuse the link at every later edit.
 *
 * Never throws: the event is on Google either way, and a row left without its
 * link gets it at the next sync or edit.
 */
export async function linkGoogleEvent(
  dbClient: unknown,
  row: { id: string; calendar_id: string },
  googleEventId: string,
): Promise<void> {
  const db = dbClient as any;
  const link = () => db.from("events").update({ google_event_id: googleEventId }).eq("id", row.id);
  let { error } = await link();
  if (error?.code === "23505") {
    ({ error } = await db.from("events").delete()
      .eq("calendar_id", row.calendar_id).eq("google_event_id", googleEventId).neq("id", row.id));
    if (!error) ({ error } = await link());
  }
  if (error) console.error(`[google-events] Could not link event ${row.id} to Google:`, error.message);
}

/** Create `event` on Google and return its id there. */
export async function createGoogleEvent(
  events: GoogleEventsWriter,
  calendarId: string,
  rowId: unknown,
  event: NewGoogleEvent,
): Promise<string | null> {
  const id = googleEventIdForRow(rowId);
  try {
    const { data } = await events.insert({ calendarId, requestBody: id ? { id, ...event } : event });
    return data.id ?? null;
  } catch (error) {
    const e = error as { code?: unknown; status?: unknown; response?: { status?: unknown } } | null;
    const taken = [e?.response?.status, e?.status, e?.code].some((s) => Number(s) === 409);
    if (!id || !taken) throw error;
    await events.patch({
      calendarId,
      eventId: id,
      requestBody: { ...event, status: "confirmed", start: forPatch(event.start), end: forPatch(event.end) },
    });
    return id;
  }
}

/** The columns `googleEventFromRow` reads. */
export const GOOGLE_EVENT_ROW_COLUMNS =
  "title, description, location, start_at, end_at, all_day, starts_on, ends_on, person_id";

export interface GoogleEventRow {
  title: string;
  description: string | null;
  location: string | null;
  start_at: string;
  end_at: string;
  all_day: boolean | null;
  starts_on: string | null;
  ends_on: string | null;
  person_id: string | null;
}

/** A stored row as the whole event Google is to hold. */
export function googleEventFromRow(row: GoogleEventRow, timeZone: string): NewGoogleEvent {
  return {
    summary: row.title,
    description: row.description || undefined,
    location: row.location || undefined,
    start: googleEventStart(row.start_at, !!row.all_day, timeZone, row.starts_on),
    end: googleEventEnd(row.end_at, !!row.all_day, timeZone, row.ends_on),
    ...(row.person_id ? { extendedProperties: { private: { person_id: row.person_id } } } : {}),
  };
}

/** Google's event in the shape of a stored row; null for one without a start or an end. */
export function googleEventValues(event: calendar_v3.Schema$Event, timeZone: string) {
  const words = {
    // No title is not no event: skipped, it would also be missing from what
    // Google listed, so clearing a title on a phone would delete the event.
    title: event.summary || UNTITLED_EVENT,
    description: event.description || null,
    location: event.location || null,
  };
  if (!event.start?.dateTime) {
    // All-day events: Google returns date strings like "2024-01-01"
    // The end date is EXCLUSIVE (a 1-day event on Jan 1 has end "2024-01-02")
    if (!event.start?.date || !event.end?.date) return null;
    // Noon UTC on each day, as ICS stores them, except where that is
    // already the next day in the family's zone (lib/google-event-times.ts).
    const { startAt, endAt, startsOn, endsOn } = googleAllDayRow(event.start.date, event.end.date, timeZone);
    return { ...words, start_at: startAt, end_at: endAt, all_day: true, starts_on: startsOn, ends_on: endsOn };
  }
  // Timed events: use the dateTime directly (includes timezone info)
  if (!event.end?.dateTime) return null;
  return {
    ...words,
    start_at: new Date(event.start.dateTime).toISOString(),
    end_at: new Date(event.end.dateTime).toISOString(),
    all_day: false,
    starts_on: null,
    ends_on: null,
  };
}
