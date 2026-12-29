/**
 * PostgREST `or` filter for the calendars whose days have no school, with
 * `{ referencedTable }` on an events query: `closes_school`, or for a calendar
 * from before that switch (null, migrations/148) `is_holidays`, which said both.
 */
export const NO_SCHOOL_CALENDARS = "closes_school.is.true,and(closes_school.is.null,is_holidays.is.true)";

/** The same rule for a calendar already in hand. */
export function closesSchool(calendar: { closes_school?: boolean | null; is_holidays?: boolean | null }): boolean {
  return calendar.closes_school ?? calendar.is_holidays ?? false;
}
