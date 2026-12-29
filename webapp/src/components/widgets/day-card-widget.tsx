"use client";

import { useRef } from "react";
import { motion } from "framer-motion";
import { DayCardBody, DayCardTabs, dayCardIcon, useDayCardNarrow, useDayCardTitle } from "@/components/day-card";
import { Card } from "@/components/ui/card";
import { useDayCard } from "@/hooks/use-day-card";
import { useEntrance } from "@/hooks/use-entrance";
import { useHomeData } from "@/hooks/use-home-data";
import { useSetting } from "@/hooks/use-queries";
import { DEFAULT_DAY_CARD, LINES, type DayCardSetting } from "@/lib/day-card";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { cn } from "@/lib/utils";

/** The family's switch (Settings -> Widgets): on unless they turned it off. */
export function useDayCardShown(): boolean {
  const { data } = useSetting<DayCardSetting>(SETTINGS_KEYS.dayCard, DEFAULT_DAY_CARD);
  return data?.show ?? DEFAULT_DAY_CARD.show;
}

const DETAIL = { sub: true, lines: LINES };

/**
 * What matters at this time of day, above the built-in Home's cards and across
 * its whole width. As tall at every hour (components/day-card.tsx).
 */
export function DayCardWidget({ className }: { className?: string }) {
  const home = useHomeData({ birthdays: false });
  const state = useDayCard(home);
  const title = useDayCardTitle(state);
  const entrance = useEntrance({ y: 8, duration: 0.22 });
  const ref = useRef<HTMLDivElement>(null);
  const narrow = useDayCardNarrow(ref);
  const quiet = state.card?.quiet ?? false;
  const Icon = dayCardIcon(state.card?.tab ?? state.now, quiet);

  return (
    <motion.section {...entrance} aria-label={title} data-testid="day-card" data-quiet={quiet || undefined} className={cn("day-card relative z-[1] mx-auto w-full max-w-[2200px]", className)}>
      <Card
        ref={ref}
        onPointerDown={state.touch}
        onKeyDown={state.touch}
        className={cn("accent-border-top flex flex-col gap-3 p-4 text-[1.125rem] leading-normal", quiet && "bg-card/55 shadow-none")}
      >
        <div className="flex h-12 items-center gap-3">
          <span className="icon-badge shrink-0">
            {/* eslint-disable-next-line react-hooks/static-components -- one of a fixed set of module-level icons */}
            <Icon className="size-5" strokeWidth={1.75} aria-hidden="true" />
          </span>
          <h2 className="line-clamp-2 min-w-0 flex-1 font-display text-lg font-semibold leading-tight">{title}</h2>
          {!narrow && <DayCardTabs state={state} />}
        </div>
        {narrow && <DayCardTabs state={state} wide />}
        <DayCardBody state={state} narrow={narrow} detail={DETAIL} />
      </Card>
    </motion.section>
  );
}
