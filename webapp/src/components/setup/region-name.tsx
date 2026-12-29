"use client";

import { useLocale } from "next-intl";
import { subdivisionOptions } from "@/lib/holidays/adapter";
import { resolveRegion } from "@/lib/holidays/region";

/** "Niedersachsen" for DE-NI, "Niederlande" for NL. A file of its own: the names come with the holiday tables, loaded when shown. */
export function RegionName({ code }: { code: string }) {
  const locale = useLocale();
  const region = resolveRegion(code);
  if (!region) return null;
  if (region.state) return <>{subdivisionOptions(region.country, [region.state], locale)[0].name}</>;
  return <>{new Intl.DisplayNames([locale], { type: "region" }).of(region.country) ?? region.country}</>;
}
