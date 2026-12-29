"use client";

import { useCallback } from "react";
import { differenceInCalendarDays } from "date-fns";
import { useTranslations } from "next-intl";
import { useFamilyTime } from "@/hooks/use-family-time";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useTimeFormat } from "@/hooks/use-time-format";

/**
 * A moment in the past as part of a sentence, on the family's clock: "today
 * at 14:05", "yesterday at 9:30", "on 8 Dec 2026 at 14:05".
 */
export function useMomentText(): (at: Date | string | number) => string {
  const t = useTranslations("common");
  const { toWall, now } = useFamilyTime();
  const { formatTime } = useTimeFormat();
  const locale = useIntlLocale();
  return useCallback(
    (at) => {
      const wall = toWall(at);
      const time = formatTime(wall);
      const days = differenceInCalendarDays(now(), wall);
      if (days <= 0) return t("momentToday", { time });
      if (days === 1) return t("momentYesterday", { time });
      return t("momentOn", { date: wall.toLocaleDateString(locale, { dateStyle: "medium" }), time });
    },
    [formatTime, locale, now, t, toWall],
  );
}
