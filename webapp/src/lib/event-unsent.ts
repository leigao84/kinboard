import type { DbClient } from "@/lib/db/postgrest";
import { asJson } from "@/lib/db/json";
import { eventRowChanged } from "@/lib/event-sync-write";

/**
 * A change to an event that its Google or CalDAV calendar has not got yet.
 *
 * The database notes it on the row in the same write that makes it
 * (docker/migrations/149_events_unsent_changes.sql): `unsent_at` is when, and
 * `unsent_base` what each changed field held before. Sending it clears the
 * note; a send that fails leaves it, and the next sync sends it again before
 * it reads the other calendar (lib/google-unsent.ts, lib/caldav-unsent.ts).
 *
 * Meanwhile the other calendar can change too. Field by field: changed only
 * here, it is sent; changed only there, it is taken over; changed on both
 * sides, the other calendar's version is kept and the event says so
 * (`sync_notice`). A change that can never be sent keeps the version here,
 * and the event says that instead (`unsent_error`).
 *
 * Pure but for the two writes at the end; no server import.
 */

export const UNSENT_FIELDS = ["title", "description", "location", "times", "person_id"] as const;
export type UnsentField = (typeof UNSENT_FIELDS)[number];

const TIME_COLUMNS = ["start_at", "end_at", "all_day", "starts_on", "ends_on"] as const;

/** Why a change can never be sent, as `events.unsent_error` holds it. */
export type UnsentError =
  /** The event is not in the other calendar any more. */
  | "gone"
  /** One date of a repeating CalDAV event, which is one object on the server. */
  | "recurring"
  /** The other calendar does not accept it: no right to write, say. */
  | "refused";

type Row = Record<string, unknown>;
type Base = Partial<Record<UnsentField, unknown>>;

/** The event as both sides are compared by; `person_id` left out where the other calendar has none. */
export interface EventValues {
  title: string;
  description: string | null;
  location: string | null;
  start_at: string;
  end_at: string;
  all_day: boolean | null;
  starts_on?: string | null;
  ends_on?: string | null;
  person_id?: string | null;
}

export interface UnsentNote {
  unsent_at: string | null;
  unsent_base: unknown;
  unsent_error: string | null;
}

export interface UnsentEvent extends EventValues, UnsentNote {
  id: string;
  calendar_id: string;
  google_event_id: string | null;
  caldav_href: string | null;
  caldav_etag: string | null;
}

/** The note's columns, for a read that compares rows with it. */
export const UNSENT_COLUMNS = "unsent_at, unsent_base, unsent_error";
const UNSENT_EVENT_COLUMNS =
  `id, calendar_id, google_event_id, caldav_href, caldav_etag, title, description, location, start_at, end_at, all_day, starts_on, ends_on, person_id, ${UNSENT_COLUMNS}`;

/** What the database is told when nothing is left to send. */
export const NOTHING_UNSENT = { unsent_at: null, unsent_base: null, unsent_error: null, unsent_tried_at: null };

const text = (value: unknown) => String(value ?? "").replace(/\r\n/g, "\n").trim();

/** One field's columns out of a row, or out of what `unsent_base` holds for it. */
export function columnsOf(field: UnsentField, source: Row): Row {
  return field === "times"
    ? Object.fromEntries(TIME_COLUMNS.map((c) => [c, source[c] ?? null]))
    : { [field]: source[field] ?? null };
}

function same(field: UnsentField, a: Row, b: Row): boolean {
  if (field !== "times") return text(a[field]) === text(b[field]);
  if (!!a.all_day !== !!b.all_day) return false;
  // Dates of an all-day event, instants of a timed one.
  return a.all_day
    ? a.starts_on && b.starts_on
      ? a.starts_on === b.starts_on && a.ends_on === b.ends_on
      : !eventRowChanged(a, b)
    : Date.parse(String(a.start_at)) === Date.parse(String(b.start_at)) && Date.parse(String(a.end_at)) === Date.parse(String(b.end_at));
}

function baseOf(row: Pick<UnsentNote, "unsent_base">): Base {
  const base = row.unsent_base;
  return base && typeof base === "object" && !Array.isArray(base) ? (base as Base) : {};
}

export interface MergedChange {
  /** Fields still to be sent, with the columns they hold here. */
  left: UnsentField[];
  here: Row;
  /** Changed on both sides: the other calendar's version is kept. */
  overruled: UnsentField[];
}

/** What is left of an unsent change once the other calendar's version is known. */
export function mergeUnsent(row: Row & Pick<UnsentNote, "unsent_base">, remote: Row): MergedChange {
  const base = baseOf(row);
  const merged: MergedChange = { left: [], here: {}, overruled: [] };
  for (const field of UNSENT_FIELDS) {
    if (!(field in base)) continue;
    const before = field === "times" ? ((base.times ?? {}) as Row) : { [field]: base[field] };
    const mine = columnsOf(field, row);
    const theirs = columnsOf(field, remote);
    if (same(field, theirs, mine) || same(field, mine, before)) continue;
    // No person named there at all: nobody changed it there.
    if (same(field, theirs, before) || (field === "person_id" && remote.person_id === undefined)) {
      merged.left.push(field);
      Object.assign(merged.here, mine);
    } else {
      merged.overruled.push(field);
    }
  }
  return merged;
}

/**
 * The columns to write for an unsent row whose other version was just read:
 * that version, the fields still to be sent kept, and the note brought up to
 * date. `next` is what a sync would write for the event.
 */
export function mergedRow(row: Row & UnsentNote, next: Row, { left, here, overruled }: MergedChange, now: string): Row {
  const base = baseOf(row);
  return {
    ...next,
    ...here,
    ...(left.length > 0
      ? {
          unsent_base: Object.fromEntries(left.map((f) => [f, base[f]])),
          // It is there again, so it can be sent.
          ...(row.unsent_error === "gone" ? { unsent_error: null } : {}),
        }
      : NOTHING_UNSENT),
    ...(overruled.length > 0 ? { sync_notice: { fields: overruled, at: now } } : {}),
  };
}

/** Whether `mergedRow` would change the stored row: its columns, or its note. */
export function mergeChangesRow(row: Row & UnsentNote, merged: Row, { left, overruled }: MergedChange): boolean {
  if (overruled.length > 0 || left.length === 0 || left.length !== Object.keys(baseOf(row)).length) return true;
  const { unsent_base: _base, ...columns } = merged;
  return eventRowChanged(row, columns);
}

/** The values of `fields` as `unsent_base` holds them; all of them for an event just created there. */
export function sentValues(row: Row, fields: readonly UnsentField[] = UNSENT_FIELDS): Row {
  return Object.fromEntries(fields.map((f) => [f, f === "times" ? columnsOf(f, row) : row[f] ?? null]));
}

/** The event with its note, if it has one. */
export async function readEventToSend(dbClient: unknown, eventId: string): Promise<UnsentEvent | null> {
  const db = dbClient as DbClient;
  const { data, error } = await db.from("events").select(UNSENT_EVENT_COLUMNS).eq("id", eventId).maybeSingle();
  if (error) throw new Error(`Could not read the event to send: ${error.message}`);
  return (data as UnsentEvent | null) ?? null;
}

/** How many a sync sends for one calendar in one run; the rest goes with the next. */
const PER_RUN = 50;

/** A calendar's events a sync has to send first, the ones not tried yet or longest ago before the others. */
export async function listUnsentEvents(dbClient: unknown, calendarId: string): Promise<UnsentEvent[]> {
  const db = dbClient as DbClient;
  const { data, error } = await db
    .from("events")
    .select(UNSENT_EVENT_COLUMNS)
    .eq("calendar_id", calendarId)
    .not("unsent_at", "is", null)
    .is("unsent_error", null)
    .order("unsent_tried_at", { ascending: true, nullsFirst: true })
    .limit(PER_RUN);
  if (error) throw new Error(`Could not read the changes still to be sent: ${error.message}`);
  return ((data ?? []) as UnsentEvent[]).filter((row) => row.unsent_at);
}

/**
 * The version of the event `row` holds has reached its calendar. In the
 * database, because the event may have been changed again meanwhile: then the
 * newer change stays to be sent.
 */
export async function markSent(
  dbClient: unknown,
  row: Pick<UnsentEvent, "id" | "unsent_at">,
  sent: Row,
): Promise<void> {
  if (!row.unsent_at) return;
  const db = dbClient as DbClient;
  const { error } = await db.rpc("event_change_sent", { p_event_id: row.id, p_ticket: row.unsent_at, p_sent: asJson(sent) });
  // Sent all the same: the next sync finds both sides alike and clears the note.
  if (error) console.error(`[event-unsent] Could not note event ${row.id} as sent:`, error.message);
}

/** A try that failed: for good with `reason`, else to be repeated. Changed again meanwhile: left alone. */
export async function markNotSent(
  dbClient: unknown,
  row: Pick<UnsentEvent, "id" | "unsent_at">,
  reason: UnsentError | null,
): Promise<void> {
  if (!row.unsent_at) return;
  const db = dbClient as DbClient;
  const { error } = await db
    .from("events")
    .update({ unsent_error: reason, unsent_tried_at: new Date().toISOString() })
    .eq("id", row.id)
    .eq("unsent_at", row.unsent_at);
  if (error) console.error(`[event-unsent] Could not note the failed try for event ${row.id}:`, error.message);
}

/** The fields a sync has just sent, by event. */
export type SentFields = Map<string, UnsentField[]>;

/**
 * `next` with the fields just sent as they were sent: what was read may be
 * from before. That is what the row holds, or, when it was changed again
 * meanwhile, what its note says the other calendar has.
 */
export function keepSent(row: Row & Pick<UnsentNote, "unsent_base">, next: Row, fields: readonly UnsentField[] | undefined): Row {
  if (!fields?.length) return next;
  const base = baseOf(row);
  const sent = (f: UnsentField) => (!(f in base) ? row : f === "times" ? ((base.times ?? {}) as Row) : { [f]: base[f] });
  return Object.assign({ ...next }, ...fields.map((f) => columnsOf(f, sent(f))));
}

/** How sending one event's change ended. */
export type SendResult =
  | { status: "sent"; fields: UnsentField[]; overruled: UnsentField[] }
  /** Changed again while it was sent; the newer change is noted. */
  | { status: "changed" }
  | { status: "never"; reason: UnsentError }
  | { status: "later"; error: unknown };

/** What a calendar app shows for the note, from a row the browser read; null when the event is in step. */
export function unsentState(row: { unsent_at?: string | null; unsent_error?: string | null }): "waiting" | UnsentError | null {
  if (!row.unsent_at) return null;
  const error = row.unsent_error;
  return error === "gone" || error === "recurring" || error === "refused" ? error : error ? "refused" : "waiting";
}

/** `events.sync_notice` as stored: read back checked, it is JSON. */
export function readSyncNotice(value: unknown): { fields: UnsentField[]; at: string } | null {
  const notice = value as { fields?: unknown; at?: unknown } | null;
  if (!notice || typeof notice !== "object" || !Array.isArray(notice.fields) || typeof notice.at !== "string") return null;
  const fields = UNSENT_FIELDS.filter((f) => (notice.fields as unknown[]).includes(f));
  return fields.length > 0 && !Number.isNaN(Date.parse(notice.at)) ? { fields, at: notice.at } : null;
}
