"use client";
/** @jsxImportSource react */
// The pragma is a no-op for Next; it makes the Playwright runner build real
// React elements when e2e/event-countdown.spec.ts renders this box to markup
// (see lib/pocket-money/creatures/skeleton.tsx).

import { Hourglass } from "lucide-react";
import { useTranslations } from "next-intl";
import { useHomeDataContext } from "@/components/layouts/home-data-context";
import { useEventCountdown } from "@/components/widgets/event-countdown-widget";
import type { HomeWidgetProps } from "./shared";
import { HomeCard, HomeEmptyLine } from "./frame";
import { HomeReadLine } from "./list-shared";

/**
 * The event countdown in a designed Home (RFC-022): the same pick as
 * today's card (components/widgets/event-countdown-widget.tsx) — the next
 * all-day or multi-day event on the family's calendar — drawn as a value:
 * the event's name, and under it the days left as one line ("in 16 days",
 * "Day 3 of 8"), where the card splits the number from its unit. A
 * designed Home is composed by the family, so a box with nothing coming
 * up says so in a line rather than vanishing.
 *
 * The pick is read from Home's shared data, as the other boxes read it:
 * the shared request already holds the card's sixty days on a Home that
 * places this box, so the box asks for no window of its own.
 */
export function EventCountdownHomeWidget({ editing }: HomeWidgetProps) {
  const t = useTranslations("eventCountdownWidget");
  const home = useHomeDataContext();
  const pick = useEventCountdown({ events: home.events, zone: home.zone });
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
        <HomeReadLine
          read={{ loading: !home.events, failed: home.eventsError && !home.events }}
          empty={<HomeEmptyLine text={t("empty")} />}
        />
      )}
    </HomeCard>
  );
}
