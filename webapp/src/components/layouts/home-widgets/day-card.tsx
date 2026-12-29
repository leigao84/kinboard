"use client";

import { useMemo, useRef } from "react";
import { DayCardBody, DayCardTabs, dayCardIcon, useDayCardNarrow, useDayCardTitle, type DayCardDetail } from "@/components/day-card";
import { useHomeDataContext } from "@/components/layouts/home-data-context";
import { useDayCard } from "@/hooks/use-day-card";
import { LINES } from "@/lib/day-card";
import type { HomeWidgetProps } from "./shared";
import { HomeCard } from "./frame";
import { useShrinkStep } from "./rest-shared";

/**
 * What leaves the card as its box shrinks: the line under the two large
 * items, then the short lines one by one, at last the tabs. The arrangement
 * follows the box alone, never the content, so it stays as the day goes on.
 */
const STEPS: readonly (DayCardDetail & { tabs: boolean })[] = [
  { sub: true, lines: LINES, tabs: true },
  { sub: false, lines: 3, tabs: true },
  { sub: false, lines: 2, tabs: true },
  { sub: false, lines: 1, tabs: true },
  { sub: false, lines: 0, tabs: true },
  { sub: false, lines: 0, tabs: false },
];

/** The day card in a box of a designed Home (components/day-card.tsx), on Home's shared data. */
export function DayCardHomeWidget({ box, editing }: HomeWidgetProps) {
  const state = useDayCard(useHomeDataContext());
  const title = useDayCardTitle(state);
  const card = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const narrow = useDayCardNarrow(card);
  const index = useShrinkStep(ref, STEPS.length, [box.width, box.height, narrow]);
  const { tabs, ...detail } = STEPS[index];
  const quiet = state.card?.quiet ?? false;
  const icon = useMemo(() => dayCardIcon(state.card?.tab ?? state.now, quiet), [state.card?.tab, state.now, quiet]);

  return (
    <div className="size-full" onPointerDown={state.touch} onKeyDown={state.touch} data-quiet={quiet || undefined}>
      <HomeCard
        ref={card}
        testId="home-day-card"
        icon={icon}
        title={title}
        right={tabs && !narrow ? <DayCardTabs state={state} /> : undefined}
        step={index}
        editing={editing}
        className={quiet ? "bg-card/55 shadow-none" : undefined}
      >
        <div ref={ref} className="flex min-h-0 flex-1 flex-col gap-[0.5em] overflow-hidden">
          {tabs && narrow && <DayCardTabs state={state} wide />}
          <DayCardBody state={state} narrow={narrow} detail={detail} />
        </div>
      </HomeCard>
    </div>
  );
}
