import type { DbClient } from "@/lib/db/postgrest";
import type { TableInsert } from "@/types/database";

/**
 * Whether a calendar sync has anything to write for an event it already has.
 *
 * Every sync (Google, ICS, CalDAV) builds the full row for each event it sees
 * and used to write it unconditionally, with a fresh `updated_at`. Google's
 * cron alone did that to every event of every subscribed calendar every 15
 * minutes — 362 rows on the household's install, each one a new row version
 * for Postgres to vacuum and, since 1.15, a change notification to every open
 * screen. One sync made a single Home screen fire 1,494 requests in twenty
 * seconds (1,460 of them for the calendar), which a small kiosk PC never
 * caught up with: the widgets sat on "loading" until somebody changed page.
 *
 * So a sync now compares first and writes only rows that differ. `updated_at`
 * is not compared — it is what the write sets, not what the event says.
 */

/** The columns to read back for comparison: `id` plus everything the sync writes. */
export function syncedColumns(next: Record<string, unknown>): string {
  return ["id", ...Object.keys(next).filter((k) => k !== "updated_at")].join(", ");
}

/**
 * True when writing `next` would change the stored row.
 *
 * Timestamps compare by instant: Postgres returns `2026-11-03T08:00:00+00:00`
 * for what the sync wrote as `2026-11-03T08:00:00.000Z`. A missing value and
 * null are the same; the database has no undefined.
 */
export function eventRowChanged(
  existing: Record<string, unknown>,
  next: Record<string, unknown>,
): boolean {
  // An all-day event written with its dates is compared by them: the
  // database derives start_at / end_at from them in the family's zone
  // (migrations/121), so the sync's own placeholders never match the stored
  // instants and would rewrite the row on every run (#733).
  const byDates = next.all_day === true && typeof next.starts_on === "string" && typeof next.ends_on === "string";
  for (const [key, value] of Object.entries(next)) {
    if (key === "updated_at") continue;
    if (byDates && (key === "start_at" || key === "end_at")) continue;
    const stored = existing[key] ?? null;
    const incoming = value ?? null;
    if (stored === incoming) continue;
    if (key.endsWith("_at") && typeof stored === "string" && typeof incoming === "string") {
      const a = Date.parse(stored);
      const b = Date.parse(incoming);
      if (!Number.isNaN(a) && a === b) continue;
    }
    return true;
  }
  return false;
}

type StoredEvent = {
  id: string;
  google_event_id: string | null;
  start_at: string;
  end_at: string;
  unsent_at: string | null;
  unsent_base: unknown;
  unsent_error: string | null;
} & Record<string, unknown>;

/** What a calendar holds, by the id its source knows an event by and by our own. */
export interface StoredEvents {
  bySourceId: Map<string, StoredEvent>;
  byId: Map<string, StoredEvent>;
}

const PAGE = 1000;

/**
 * Every row of a calendar, with the columns `rows` would write.
 *
 * Each sync used to look its events up one at a time, so a calendar with a
 * thousand events cost a thousand requests per run with nothing to write.
 * Paged by id, because PostgREST can be set up to cut an answer short; a row
 * that comes or goes meanwhile then moves no other row to another page.
 *
 * Throws when a page cannot be read: a part of the rows would read as events
 * missing here.
 */
export async function readStoredEvents(
  dbClient: unknown,
  calendarId: string,
  rows: readonly Record<string, unknown>[],
): Promise<StoredEvents> {
  const db = dbClient as any;
  // With the note of a change made here and not sent yet (lib/event-unsent.ts).
  const columns = `${syncedColumns({ google_event_id: null, start_at: null, end_at: null, ...rows[0] })}, unsent_at, unsent_base, unsent_error`;
  const stored: StoredEvents = { bySourceId: new Map(), byId: new Map() };
  let last: string | null = null;
  for (;;) {
    let query = db.from("events").select(columns).eq("calendar_id", calendarId);
    if (last !== null) query = query.gt("id", last);
    const { data, error } = await query.order("id").limit(PAGE);
    if (error) throw new Error(`Could not read the stored events: ${error.message}`);
    const page = (data ?? []) as StoredEvent[];
    for (const row of page) {
      stored.byId.set(row.id, row);
      if (row.google_event_id && !stored.bySourceId.has(row.google_event_id)) stored.bySourceId.set(row.google_event_id, row);
    }
    if (page.length < PAGE) return stored;
    last = page[page.length - 1].id;
  }
}

const INSERT_BATCH = 100;

/**
 * Stores new events, a hundred to a request: a first read of a year brings
 * many at once. When a batch is refused, its events are stored one by one, so
 * that one bad event does not keep the others out. `failed` counts an error;
 * a 23505 is none, another run stored the event meanwhile. Returns how many
 * were stored.
 */
export async function insertEvents(
  db: DbClient,
  rows: readonly TableInsert<"events">[],
  failed: (error: { message: string } | null) => boolean,
): Promise<number> {
  let created = 0;
  for (let i = 0; i < rows.length; i += INSERT_BATCH) {
    const batch = rows.slice(i, i + INSERT_BATCH);
    if (batch.length > 1) {
      const { error } = await db.from("events").insert(batch);
      if (!error) {
        created += batch.length;
        continue;
      }
    }
    for (const row of batch) {
      const { error } = await db.from("events").insert(row);
      if (error?.code !== "23505" && !failed(error)) created++;
    }
  }
  return created;
}
