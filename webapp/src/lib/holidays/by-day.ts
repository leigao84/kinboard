import { getHolidays, getObservances, type Holiday } from "@/lib/holidays";
import { toLocalDateKey } from "@/lib/local-date";

// A file of its own: the rules of every country come with it, and
// lib/calendar-markers.ts is on every page (e2e/first-load-imports.spec.ts).

/** Day key -> the built-in public holiday on it, for every year the range touches, named in `locale`. */
export function holidaysByDay(region: string, from: Date, to: Date, locale: string = "en"): Map<string, Holiday> {
  const fromKey = toLocalDateKey(from);
  const toKey = toLocalDateKey(to);
  const out = new Map<string, Holiday>();
  for (let year = from.getFullYear(); year <= to.getFullYear(); year++) {
    // The observances the countdown lists -- Halloween, Mother's Day -- too,
    // after the holidays: a holiday wins a day it shares with one.
    for (const holiday of [...getHolidays(region, year, locale), ...getObservances(region, year, locale)]) {
      const key = toLocalDateKey(holiday.date);
      if (key >= fromKey && key <= toKey && !out.has(key)) out.set(key, holiday);
    }
  }
  return out;
}
