import { startOfDay, subDays } from "date-fns";
import { CALENDAR_SYNC_PAST_DAYS } from "@/lib/calendar-sync-range";
import type { Calendar } from "@/types/database";

/**
 * The names of the calendars that hold less history here than is asked for.
 *
 * An ICS or CalDAV calendar keeps only the last CALENDAR_SYNC_PAST_DAYS days
 * in Tiedenwerk, and a month before that looked like one without events.
 * `from` is the first day shown, or null for "any time", as a search means it.
 */
export function shortHistoryCalendars(
  calendars: readonly Pick<Calendar, "name" | "ics_url" | "caldav_url">[] | undefined,
  from: Date | null,
  now: Date,
): string[] {
  if (from && from >= subDays(startOfDay(now), CALENDAR_SYNC_PAST_DAYS)) return [];
  return (calendars ?? []).filter((c) => c.ics_url || c.caldav_url).map((c) => c.name);
}
