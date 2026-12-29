import type Holidays from "date-holidays-parser";
import type { HolidayData } from "date-holidays-parser";
import { COUNTRY_FILES } from "./country-files";
import { resolveRegion } from "./region";

/**
 * The holiday rules in memory, one country at a time. A family lives in one
 * country; the rules of all 38 and the code that reads them were 136 kB in the
 * first load of every page with a date on it.
 *
 * lib/holidays/adapter.ts computes from what is here, at once, on every
 * render. So the rules come first: in the browser through
 * `useHolidayRules` (hooks/use-holiday-rules.ts), on the server with
 * `await loadHolidayRules(region)`.
 */

interface CountryRules {
  Parser: typeof Holidays;
  data: HolidayData;
}

export type RulesState = "ready" | "failed" | "missing";

const loaded = new Map<string, CountryRules>();
const failed = new Set<string>();
const listeners = new Set<() => void>();

function announce() {
  for (const listener of [...listeners]) listener();
}

export function subscribeHolidayRules(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** `failed`: the last attempt did not work, and nothing is there yet. */
export function holidayRulesState(country: string): RulesState {
  return loaded.has(country) ? "ready" : failed.has(country) ? "failed" : "missing";
}

/** Loads the rules of `region`'s country; nothing to do when they are there or the region is not offered. Rejects when they cannot be loaded. */
export async function loadHolidayRules(region: string | null | undefined): Promise<void> {
  const country = resolveRegion(region)?.country;
  if (!country || loaded.has(country)) return;
  try {
    const [parser, data] = await Promise.all([import("date-holidays-parser"), COUNTRY_FILES[country]()]);
    loaded.set(country, { Parser: parser.default, data });
    failed.delete(country);
  } catch (error) {
    failed.add(country);
    throw error;
  } finally {
    announce();
  }
}

/**
 * The rules of an offered country. Throws when they are not loaded: an empty
 * answer would say that a day off is a school day.
 */
export function holidayRules(country: string): CountryRules {
  const rules = loaded.get(country);
  if (!rules) throw new Error(`holiday rules of ${country} are not loaded`);
  return rules;
}
