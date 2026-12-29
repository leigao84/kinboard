import type { IcsEvent, SourceFeed } from "@/lib/ics-fetcher";
import { CALENDAR_FIRST_READ_PAST_DAYS, CALENDAR_HISTORY_DAYS } from "@/lib/calendar-sync-range";

/**
 * What an ICS or CalDAV sync does with the time before its window.
 *
 * A sync asks for the last 30 days and what is ahead. An event that is stored
 * and not in the answer was deleted at its source, if it lies in the window;
 * if it lies before it, it was not asked for, and stays. It stays until it is
 * two years old, when the nightly clean-up takes it (migrations/158).
 *
 * Only an event the source still lists is held to what the source says now,
 * its past included: a series moved to another weekday, a renamed one, a date
 * taken out. Otherwise the old dates would stand beside the new ones. One it
 * no longer lists may have been deleted or merely be old (many feeds drop
 * what is over), and those cannot be told apart.
 *
 * The first read of a calendar goes a year back (`firstReadFrom`).
 */

const DAY_MS = 86_400_000;

/** The most events a first read takes from before the window: the newest ones, so that a big feed does not fill a small server. */
export const FIRST_READ_MAX_EVENTS = 2000;

/** How often the first read of the past is tried when the source does not answer it, or its events cannot be saved. */
export const HISTORY_READ_TRIES = 3;

/** What a calendar's row says about its past (migrations/158). */
export interface HistoryState {
  /** The first day this calendar's events are held from; null before its past was read. */
  history_from?: string | null;
  history_reads_left?: number | null;
  /** last_full_sync_at as the last full read that keeps the past left it (lib/calendar-full-read.ts). */
  history_full_sync_at?: string | null;
  last_full_sync_at?: string | null;
}

const instant = (value: string | null | undefined): number | null => (value ? Date.parse(value) : null);

/**
 * Whether the last full read was an older version's, which deletes everything
 * before its window and does not know these columns: after going back to one
 * and updating again, the past on record is not there any more.
 */
const pastLost = (state: HistoryState): boolean => instant(state.last_full_sync_at) !== instant(state.history_full_sync_at);

const triesLeft = (state: HistoryState | null | undefined): number =>
  !state || (state.history_from && pastLost(state))
    ? HISTORY_READ_TRIES
    : Math.min(HISTORY_READ_TRIES, Math.max(0, state.history_reads_left ?? HISTORY_READ_TRIES));

/** Whether the calendar's past is still to be read, for which "nothing changed" is no answer. */
export function historyDue(state: HistoryState | null | undefined): boolean {
  return (!state?.history_from || pastLost(state)) && triesLeft(state) > 0;
}

export function firstReadFrom(now: Date): Date {
  return new Date(now.getTime() - CALENDAR_FIRST_READ_PAST_DAYS * DAY_MS);
}

/**
 * What to record after a read: `from` is where the past read now begins, null
 * when that read failed, "undecided" when it said nothing and is to be done again.
 */
export function afterHistoryRead(state: HistoryState | null | undefined, from: Date | null | "undecided", windowStart: Date): HistoryState {
  if (!historyDue(state)) return {};
  if (from === "undecided") return { history_from: null, history_reads_left: triesLeft(state) };
  const left = triesLeft(state) - 1;
  if (from) return { history_from: from.toISOString().slice(0, 10), history_reads_left: 0 };
  return left > 0 ? { history_from: null, history_reads_left: left } : { history_from: windowStart.toISOString().slice(0, 10), history_reads_left: 0 };
}

/** The newest FIRST_READ_MAX_EVENTS of a first read's past, and the day they begin. */
export function limitFirstRead<E extends IcsEvent>(events: readonly E[], from: Date): { events: E[]; from: Date } {
  if (events.length <= FIRST_READ_MAX_EVENTS) return { events: [...events], from };
  const newest = [...events].sort((a, b) => Date.parse(b.start_at) - Date.parse(a.start_at)).slice(0, FIRST_READ_MAX_EVENTS);
  // The oldest day kept may be cut in two: it is complete from the day after.
  return { events: newest, from: new Date(Date.parse(newest[newest.length - 1].start_at) + DAY_MS) };
}

/** Everything the source still lists from before the window, for a first read. */
export function pastOf<E extends IcsEvent>(feed: SourceFeed<E>, from: Date, windowStart: Date): E[] {
  return [...feed.uids].flatMap((uid) => feed.occurrences(uid, from, windowStart) ?? []);
}

/** An event as it is stored: what is needed of it here. */
export interface StoredPast {
  title?: unknown;
  all_day?: unknown;
  starts_on?: unknown;
  ends_on?: unknown;
  start_at?: unknown;
  end_at?: unknown;
}

/** The event a stored id belongs to: lib/ics-fetcher.ts writes `<uid>__<start>` for one date of a series. */
const seriesOf = (uid: string) => uid.replace(/__\d{4}-\d\d-\d\dT[\d:.]+Z$/, "");

const time = (value: unknown): number => (typeof value === "string" ? Date.parse(value) : NaN);

/** The same event whatever its id: an all-day one by its dates, because its times are the server's here and the family's there. */
const contentOf = (row: StoredPast): string =>
  JSON.stringify(row.all_day && row.starts_on ? [row.title, row.starts_on, row.ends_on] : [row.title, time(row.start_at), time(row.end_at)]);

/**
 * Of the stored events the read did not bring: which are gone (`gone`), and
 * which events from before the window the source has instead (`past`).
 *
 * `missing` are by the source's own id. `replaced`: the calendar has another
 * address now and nothing in common with what is stored, so none of it is
 * this calendar's past. `undecided`: it answered without a single event, which
 * tells neither, so nothing that took place goes yet.
 *
 * `read` is everything the read brought. Some sources give their events new
 * ids each time; a stored event that came again under another id is replaced
 * by it, or every sync would leave a copy while it is at the window's edge.
 */
export function reconcilePast<E extends IcsEvent>({
  missing,
  read,
  feed,
  windowStart,
  now,
  replaced = false,
  undecided = false,
}: {
  missing: ReadonlyMap<string, StoredPast>;
  read: Iterable<StoredPast>;
  feed: SourceFeed<E>;
  windowStart: Date;
  now: Date;
  replaced?: boolean;
  undecided?: boolean;
}): { past: E[]; gone: Set<string> } {
  // A day of margin: an all-day event ends at the family's midnight here and
  // at the server's there, and must not count as deleted for the hours between.
  const until = undecided ? now : new Date(windowStart.getTime() + DAY_MS);
  // One day short of what the clean-up removes, or a series would bring it back every time.
  const horizon = now.getTime() - (CALENDAR_HISTORY_DAYS - 1) * DAY_MS;
  const isPast = (row: StoredPast) => time(row.end_at) < until.getTime();

  const byEvent = new Map<string, [string, StoredPast][]>();
  for (const [uid, row] of missing) byEvent.set(seriesOf(uid), [...(byEvent.get(seriesOf(uid)) ?? []), [uid, row]]);

  const again = new Set([...read].map(contentOf));
  const past: E[] = [];
  const gone = new Set<string>();
  for (const [event, rows] of byEvent) {
    const old = rows.filter(([, row]) => isPast(row));
    // From the day of the oldest one stored: a series is corrected, not filled up further with every read.
    // A single event that was moved out of the window may be anywhere before it.
    const earliest = Math.min(...old.map(([, row]) => time(row.start_at)));
    const from = Math.max(horizon, Number.isFinite(earliest) ? Math.floor(earliest / DAY_MS) * DAY_MS : rows.some(([uid]) => uid === event) ? horizon : until.getTime());
    const listed = feed.uids.has(event) ? feed.occurrences(event, new Date(from), until) : null;
    if (listed) past.push(...listed);
    const uids = new Set(listed?.map((e) => e.uid));
    for (const [uid, row] of rows) {
      if (uids.has(uid)) continue;
      if (!isPast(row) || replaced || again.has(contentOf(row)) || (listed && time(row.start_at) >= from)) gone.add(uid);
    }
  }
  return { past, gone };
}

/** Whether what is stored and what was read have an event in common. */
export function sharesEvents(storedUids: Iterable<string>, feed: SourceFeed): boolean {
  for (const uid of storedUids) if (feed.uids.has(seriesOf(uid))) return true;
  return false;
}
