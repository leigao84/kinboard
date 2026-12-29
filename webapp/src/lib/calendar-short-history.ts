import { startOfDay, subDays } from "date-fns";
import { CALENDAR_HISTORY_DAYS, CALENDAR_SYNC_PAST_DAYS } from "@/lib/calendar-sync-range";
import type { Calendar } from "@/types/database";

export interface ShortHistory {
  name: string;
  /** The first day this calendar's events are here from. */
  from: Date;
}

/**
 * The calendars that hold less history here than is asked for, and since when.
 *
 * An ICS or CalDAV calendar is read a year back once and its events are kept
 * for CALENDAR_HISTORY_DAYS (lib/calendar-history.ts); before that first read
 * it has CALENDAR_SYNC_PAST_DAYS. A month before looked like one without
 * events. `from` is the first day shown, or null for "any time", as a search
 * means it.
 */
export function shortHistoryCalendars(
  calendars: readonly Pick<Calendar, "name" | "ics_url" | "caldav_url" | "history_from">[] | undefined,
  from: Date | null,
  now: Date,
): ShortHistory[] {
  const today = startOfDay(now);
  const oldest = subDays(today, CALENDAR_HISTORY_DAYS);
  return (calendars ?? [])
    .filter((c) => c.ics_url || c.caldav_url)
    .map(({ name, history_from }) => {
      const begins = history_from ? new Date(`${history_from}T00:00:00`) : subDays(today, CALENDAR_SYNC_PAST_DAYS);
      return { name, from: begins > oldest ? begins : oldest };
    })
    .filter((c) => !from || from < c.from);
}
