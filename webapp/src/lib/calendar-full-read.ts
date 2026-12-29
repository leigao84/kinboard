/**
 * When a feed's "nothing changed" answer may be believed.
 *
 * The ICS sync sends the stored ETag (a 304 skips the parse) and the CalDAV
 * sync compares the CTag (equal skips the REPORT). Both are keyed on the
 * calendar's *content*, but the rows a sync writes cover a *window* measured
 * from the day it parsed: a repeating event is expanded only up to the far
 * edge of that window. A feed nobody edits — school holidays, a club's
 * fixtures, a shared calendar set up once — says "unchanged" for ever, so
 * the window never moves, and week by week the far end of the calendar
 * empties out.
 *
 * So the change token is trusted only while the last full read is younger
 * than FULL_READ_MAX_AGE_DAYS. That age is measured from
 * `calendars.last_full_sync_at`, which only a full read writes —
 * `last_synced_at` is also bumped by every 304 / unchanged CTag, which is
 * exactly why the ICS sync's own seven-day rule never fired.
 */

/**
 * Comfortably inside the shortest sync range (60 days ahead), so the window
 * can never advance past the events last parsed by more than a week.
 */
export const FULL_READ_MAX_AGE_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * True while a full read at `lastFullReadAt` is recent enough to keep
 * relying on the feed's change token. No full read on record (a calendar
 * added before this was tracked, or never parsed) is never recent.
 */
export function fullReadIsRecent(
  lastFullReadAt: string | null | undefined,
  nowMs: number,
  maxAgeDays: number = FULL_READ_MAX_AGE_DAYS,
): boolean {
  if (!lastFullReadAt) return false;
  const at = new Date(lastFullReadAt).getTime();
  if (!Number.isFinite(at)) return false;
  const age = nowMs - at;
  // A timestamp from the future (a clock that jumped back) is not trusted
  // either: re-reading costs one fetch, trusting it could cost weeks.
  return age >= 0 && age < maxAgeDays * DAY_MS;
}

/** What a calendar's row says about its last full read. */
export interface FullReadState {
  last_full_sync_at?: string | null;
  last_full_sync_range_days?: number | null;
  sync_write_failures?: number | null;
}

/**
 * When the calendar was last read in full over the range the family has now.
 * A read over another range says nothing about this one: after a change from
 * two months to a year, "unchanged" would leave the other ten months empty.
 */
export function lastFullReadOf(state: FullReadState | null | undefined, futureDays: number): string | null {
  return state?.last_full_sync_range_days === futureDays ? state.last_full_sync_at ?? null : null;
}

/**
 * How many full reads in a row may leave events unsaved before the change
 * token is trusted again. A short database outage is over by the next run;
 * an event the database always rejects is not, and must not make every run a
 * full read for ever. After this it is tried again when the calendar changes,
 * at the weekly full read, and by "Sync now".
 */
export const FAILED_WRITE_ATTEMPTS = 3;

/**
 * What to record after a full read that left `notSaved` events unwritten.
 * With no last_full_sync_at on record the next run reads in full again.
 */
export function afterFullRead(notSaved: number, previousFailures: number | null | undefined, futureDays: number, now: string) {
  const failures = notSaved > 0 ? (previousFailures ?? 0) + 1 : 0;
  const readAgain = failures > 0 && failures < FAILED_WRITE_ATTEMPTS;
  const at = readAgain ? null : now;
  return {
    last_full_sync_at: at,
    // The same again: an older version writes only the first (lib/calendar-history.ts).
    history_full_sync_at: at,
    last_full_sync_range_days: futureDays,
    sync_write_failures: failures,
    ...(notSaved > 0 ? {} : { last_synced_at: now }),
  };
}

/** The ETag to send with the ICS request: the stored one, or none when a full read is due. */
export function icsConditionalEtag(
  storedEtag: string | null | undefined,
  lastFullReadAt: string | null | undefined,
  nowMs: number,
): string | null {
  return storedEtag && fullReadIsRecent(lastFullReadAt, nowMs) ? storedEtag : null;
}

/** Whether the CalDAV sync may skip the REPORT because the CTag did not change. */
export function caldavCtagUnchanged(
  storedCtag: string | null | undefined,
  fetchedCtag: string | null | undefined,
  lastFullReadAt: string | null | undefined,
  nowMs: number,
): boolean {
  if (!storedCtag || !fetchedCtag || storedCtag !== fetchedCtag) return false;
  return fullReadIsRecent(lastFullReadAt, nowMs);
}
