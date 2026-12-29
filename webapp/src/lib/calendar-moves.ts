import { birthdayKeyOfEvent } from "@/lib/birthday-list";
import type { CalendarEvent } from "@/lib/calendar-event";
import { isTaskEventId } from "@/lib/calendar-markers";
import { isReadOnlyCalendar, type WritableCalendar } from "@/lib/calendar-write-mode";

/*
  Which events can be moved by hand, and where one is drawn while it is being
  saved: the part of it the calendar page needs from the start. The arithmetic
  of a move is in lib/calendar-drag.ts, which is fetched with the code that moves.
*/

/** Why an event stays where it is, or null when it can be moved. */
export type StaysReason = "birthday" | "holiday" | "readOnly";

export function whyItStays(
  event: Pick<CalendarEvent, "id" | "calendar_id" | "is_holiday">,
  calendars: readonly WritableCalendar[] | undefined,
): StaysReason | null {
  if (birthdayKeyOfEvent(event.id)) return "birthday";
  if (event.is_holiday) return "holiday";
  const calendar = calendars?.find((c) => c.id === event.calendar_id);
  return !calendar || isTaskEventId(event.id) || isReadOnlyCalendar(calendar) ? "readOnly" : null;
}

/** The events with those on their way to a new place already drawn there. */
export function withPending(events: CalendarEvent[], pending: ReadonlyMap<string, CalendarEvent>): CalendarEvent[] {
  if (pending.size === 0) return events;
  const missing = [...pending.values()].filter(
    (p) =>
      !events.some((e) => e.id === p.id) &&
      // "All events" makes the occurrences again: the one that was moved comes back under another id.
      !events.some((e) => p.series_id && e.series_id === p.series_id && e.start.getTime() === p.start.getTime()),
  );
  return [...events.map((e) => pending.get(e.id) ?? e), ...missing];
}
