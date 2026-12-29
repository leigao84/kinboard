/**
 * How far ahead ICS and CalDAV calendars sync, per family (discussion #349).
 *
 * The past side of the window is fixed at `CALENDAR_SYNC_PAST_DAYS` and not
 * configurable: what is read again each time. What was read once stays for
 * `CALENDAR_HISTORY_DAYS` (lib/calendar-history.ts) — only the future side is, because that's the one that truncates a school year's fixture list or a shared
 * iCloud calendar at a fixed two months. Three choices only, so "invalid"
 * means "anything else, including no setting at all" and always falls back
 * to the pre-existing default rather than becoming an error a family sees.
 */
export const CALENDAR_SYNC_PAST_DAYS = 30;
/** Two years: an event older than this is removed at night (migrations/158). */
export const CALENDAR_HISTORY_DAYS = 731;
/** How far back the first read of a calendar goes, where its server gives that much. */
export const CALENDAR_FIRST_READ_PAST_DAYS = 365;
export const CALENDAR_SYNC_RANGE_DAYS = [60, 180, 365] as const;
export type CalendarSyncRangeDays = (typeof CALENDAR_SYNC_RANGE_DAYS)[number];
export const DEFAULT_CALENDAR_SYNC_RANGE_DAYS: CalendarSyncRangeDays = 60;

export function isCalendarSyncRangeDays(value: unknown): value is CalendarSyncRangeDays {
  return (
    typeof value === "number" &&
    (CALENDAR_SYNC_RANGE_DAYS as readonly number[]).includes(value)
  );
}

/** A missing or invalid stored value means 60 — never a wider sync than asked for. */
export function normalizeCalendarSyncRangeDays(value: unknown): CalendarSyncRangeDays {
  return isCalendarSyncRangeDays(value) ? value : DEFAULT_CALENDAR_SYNC_RANGE_DAYS;
}
