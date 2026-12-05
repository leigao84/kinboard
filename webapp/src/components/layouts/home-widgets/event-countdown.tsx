"use client";

import { Hourglass } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEventCountdown } from "@/components/widgets/event-countdown-widget";
import type { HomeWidgetProps } from "./shared";
import { HomeCard, HomeEmptyLine } from "./frame";

/**
 * The event countdown in a designed Home (RFC-022): the same pick as
 * today's card (components/widgets/event-countdown-widget.tsx) — the next
 * all-day or multi-day event on the family's calendar — drawn as a value:
 * the event's name, and under it the days left as one line ("in 16 days",
 * "Day 3 of 8"), where the card splits the number from its unit. A
 * designed Home is composed by the family, so a box with nothing coming
 * up says so in a line rather than vanishing.
 */
export function EventCountdownHomeWidget({ editing }: HomeWidgetProps) {
  const t = useTranslations("eventCountdownWidget");
  const pick = useEventCountdown();
  const stateText = !pick
    ? null
    : pick.state === "inProgress"
      ? t("dayOf", { day: pick.day, total: pick.totalDays })
      : pick.state === "today"
        ? t("today")
        : pick.daysUntil === 1
          ? t("tomorrow")
          : t("inDays", { count: pick.daysUntil });
  return (
    <HomeCard testId="home-widget-event-countdown" icon={Hourglass} title={t("title")} editing={editing} href="/calendar">
      {pick ? (
        <div className="flex min-w-0 flex-col items-start gap-[0.3em]">
          <span className="home-body min-w-0 max-w-full truncate font-medium leading-snug">{pick.title}</span>
          <span className="font-display home-value leading-none">{stateText}</span>
        </div>
      ) : (
        <HomeEmptyLine text={t("empty")} />
      )}
    </HomeCard>
  );
}
