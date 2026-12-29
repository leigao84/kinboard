"use client";

import { useTranslations } from "next-intl";
import { useHolidayRules } from "@/hooks/use-holiday-rules";
import { TYPE } from "@/components/type-scale";

/** Said where the holidays of `region` would be, when its rules could not be loaded: no holidays shown is not none. It goes when they come. */
export function HolidaysNotLoaded({ region, className = "" }: { region: string | null; className?: string }) {
  const t = useTranslations("holidays");
  const { isError } = useHolidayRules(region);
  if (!isError) return null;
  return (
    <p role="status" className={`break-words ${TYPE.meta} ${className}`}>
      {t("loadFailed")}
    </p>
  );
}
