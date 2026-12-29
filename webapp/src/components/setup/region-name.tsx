"use client";

import { useLocale } from "next-intl";
import { subdivisionOptions } from "@/lib/holidays/adapter";
import { useHolidayRules } from "@/hooks/use-holiday-rules";
import { resolveRegion } from "@/lib/holidays/region";

/** "Niedersachsen" for DE-NI, "Niederlande" for NL. A file of its own: the names come with the country's holiday rules, loaded when shown. */
export function RegionName({ code }: { code: string }) {
  const locale = useLocale();
  const region = resolveRegion(code);
  const rules = useHolidayRules(region?.state ? code : null);
  if (!region) return null;
  // Its code when the names cannot be loaded.
  if (region.state && !rules.ready) return rules.isError ? <>{region.code}</> : null;
  if (region.state) return <>{subdivisionOptions(region.country, [region.state], locale)[0].name}</>;
  return <>{new Intl.DisplayNames([locale], { type: "region" }).of(region.country) ?? region.country}</>;
}
