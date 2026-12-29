"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { OnDemandModule } from "@/lib/on-demand";
import { holidayRulesState, loadHolidayRules, subscribeHolidayRules, type RulesState } from "@/lib/holidays/rules";
import { resolveRegion } from "@/lib/holidays/region";

/** One per country asked for: it keeps trying, sooner when the network is back (lib/on-demand.ts). */
const modules = new Map<string, OnDemandModule<true>>();

function moduleOf(country: string): OnDemandModule<true> {
  let known = modules.get(country);
  if (!known) modules.set(country, (known = new OnDemandModule(() => loadHolidayRules(country).then(() => true as const))));
  return known;
}

export interface HolidayRules {
  /** The region once its country's rules are here; null before, and for no region. Compute holidays for this one. */
  ready: string | null;
  /** On their way. */
  isLoading: boolean;
  /** The last attempt failed; it is tried again. */
  isError: boolean;
}

/**
 * Loads the holiday rules of `region`'s country, and of that country only.
 * After a change of country the old one's holidays go at once: `ready` is
 * null until the new rules are here, never another country's.
 */
export function useHolidayRules(region: string | null): HolidayRules {
  const country = resolveRegion(region)?.country ?? null;
  const read = useCallback((): RulesState => (country ? holidayRulesState(country) : "missing"), [country]);
  const state = useSyncExternalStore(subscribeHolidayRules, read, read);
  const wanted = country !== null && state !== "ready";
  useEffect(() => (wanted ? moduleOf(country!).need() : undefined), [wanted, country]);
  return { ready: state === "ready" ? region : null, isLoading: country !== null && state === "missing", isError: country !== null && state === "failed" };
}
