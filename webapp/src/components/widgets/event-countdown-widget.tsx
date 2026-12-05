"use client";

import { useMemo } from "react";
import { Hourglass } from "lucide-react";
import { useTranslations } from "next-intl";
import { WidgetCard } from "@/components/widget-card";
import { useHomeEvents } from "@/hooks/use-home-data";
import { pickEventCountdown, type EventCountdownPick } from "@/lib/event-countdown";

/**
 * The countdown card's pick, shared by today's Home card and the designed
 * Home's box: the next notable event on the family's calendar
 * (lib/event-countdown.ts), read from Home's shared events window — the
 * window is sixty days because this card looks that far (lib/home-data.ts),
 * and every other widget still cuts its own days from the same request.
 * Null while the events load, and whenever nothing qualifies: the card is
 * not shown at all then.
 */
export function useEventCountdown(): EventCountdownPick | null {
  const { data: events, zone, today } = useHomeEvents();
  return useMemo(
    () => pickEventCountdown(events, new Date(), zone),
    // `today` stands in for the day turning over: the pick is recomputed
    // when the day does, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [events, zone, today],
  );
}

/** The pick's state as the card's big line: a number of days, or the words for today, tomorrow and under way. */
export function EventCountdownState({ pick }: { pick: EventCountdownPick }) {
  const t = useTranslations("eventCountdownWidget");
  if (pick.state === "inProgress") {
    return <span className="font-display text-lg leading-tight">{t("dayOf", { day: pick.day, total: pick.totalDays })}</span>;
  }
  if (pick.state === "today") {
    return <span className="font-display text-xl leading-tight">{t("today")}</span>;
  }
  if (pick.daysUntil === 1) {
    return <span className="font-display text-xl leading-tight">{t("tomorrow")}</span>;
  }
  return (
    <span className="flex flex-col items-center leading-none" aria-label={t("inDays", { count: pick.daysUntil })}>
      <span className="font-display text-xl tabular-nums">{pick.daysUntil}</span>
      <span className="text-2xs text-muted-foreground" aria-hidden="true">
        {t("daysUnit", { count: pick.daysUntil })}
      </span>
    </span>
  );
}

/**
 * Home's event countdown: the family's next all-day or multi-day event —
 * a trip, a break, a birthday — with the days left, or the day it is on
 * while it runs. The family's own countdowns (the Countdown card) are
 * typed in by hand; this one is read off the calendar, so it is there for
 * the trips nobody thought to make a countdown for. Renders nothing when
 * nothing qualifies.
 */
export function EventCountdownWidget() {
  const t = useTranslations("eventCountdownWidget");
  const pick = useEventCountdown();
  if (!pick) return null;
  return (
    <WidgetCard title={t("title")} icon={Hourglass} href="/calendar">
      <div className="flex items-center gap-2 rounded-lg bg-muted/30 p-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{pick.title}</span>
        <EventCountdownState pick={pick} />
      </div>
    </WidgetCard>
  );
}
