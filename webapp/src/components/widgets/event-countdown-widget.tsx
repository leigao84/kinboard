"use client";

import { useEffect, useMemo, useState } from "react";
import { Hourglass } from "lucide-react";
import { useTranslations } from "next-intl";
import { WidgetCard } from "@/components/widget-card";
import { useHomeEvents } from "@/hooks/use-home-data";
import { pickEventCountdown, type EventCountdownPick } from "@/lib/event-countdown";

/** What the countdown reads, from Home's shared data when a designed Home hands it over (RFC-022). */
export interface EventCountdownSource {
  events: ReturnType<typeof useHomeEvents>["data"];
  zone: ReturnType<typeof useHomeEvents>["zone"];
}

/**
 * The countdown card's pick, shared by today's Home card and the designed
 * Home's box: the next notable event on the family's calendar
 * (lib/event-countdown.ts), read from Home's shared events window — the
 * window is sixty days on a Home with this card, because the card looks
 * that far (lib/home-data.ts),
 * and every other widget still cuts its own days from the same request.
 * Null while the events load, and whenever nothing qualifies: the card is
 * not shown at all then.
 *
 * Given `shared` (Home's data from HomeDataProvider), it takes the events
 * and the zone from there, and its own query stays off. On a designed Home
 * the shared request already holds the sixty days when this card is among
 * the Home's widgets (homeDataNeeds counts it); a window of the box's own
 * would be sized from the built-in Home's widget visibility — where the
 * card is off by default — so it would come back a fortnight wide, and as
 * a second request beside the shared one.
 */
export function useEventCountdown(shared?: EventCountdownSource): EventCountdownPick | null {
  const own = !shared;
  const ownEvents = useHomeEvents({ enabled: own });
  const events = shared ? shared.events : ownEvents.data;
  const zone = shared ? shared.zone : ownEvents.zone;
  // The moment, ticking each minute as the today strip's does: a stay
  // that ends at 11:00 is past from 11:00, not from the next refetch or
  // the day turning over. The pick is whole days on the family's clock,
  // so a minute is all the resolution it needs.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  return useMemo(() => pickEventCountdown(events, now, zone), [events, zone, now]);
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
