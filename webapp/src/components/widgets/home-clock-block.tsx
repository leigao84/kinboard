"use client";

import type { ReactNode } from "react";
import { motion } from "framer-motion";
import { useEntrance } from "@/hooks/use-entrance";
import { useTranslations } from "next-intl";
import { ClockProvider, ClockTime } from "@/components/widgets/clock";
import { DateAndWeek } from "@/components/widgets/date-week";
import { Greeting } from "@/components/widgets/greeting";
import { FamilyMembers } from "@/components/widgets/family-members";
import { TodayStrip } from "@/components/widgets/today-strip";
import type { HomeLayout } from "@/hooks/use-home-layout";

interface HomeClockBlockProps {
  /** Home's compact/classic switch (per browser). */
  layout: HomeLayout;
  /** The family's "show seconds" clock setting. */
  showSeconds: boolean;
  /** The family's pinned note, stood to the left of the clock (classic Home only). */
  note?: ReactNode;
  /** Today's strip under the members; false while the day card shows the day. */
  strip?: boolean;
}

// On a landscape wall the note reserves its actual width, capped at 38%.
// On a phone it follows the day in reading order. Neither needs an overlay.
const NOTE_SLOT =
  "relative z-[2] mb-8 flex w-full max-w-[34rem] justify-center empty:hidden " +
  "landscape:lg:mb-0 landscape:lg:w-fit landscape:lg:max-w-[min(38%,46rem)] " +
  "landscape:lg:shrink-0 landscape:lg:pt-14 landscape:lg:pb-6";

export function HomeClockBlock({ layout, showSeconds, note, strip = true }: HomeClockBlockProps) {
  const t = useTranslations("dashboard");
  const entrance = useEntrance({ y: 8, duration: 0.22 });
  const compact = layout === "compact";
  const beside = !compact && note;

  return (
    <section
      className={`relative z-[1] flex items-center justify-center hero-block ${compact ? "flex-col portrait:md:grid portrait:md:grid-cols-2 portrait:md:gap-6 py-4" : "flex-1 flex-col"} ${beside ? "landscape:lg:flex-row-reverse landscape:lg:gap-8" : ""}`}
      aria-label={t("ariaClock")}
      // Where a festival's fireworks go up (RFC-020 §3.3): over the clock in here.
      data-festival-anchor="clock"
      data-home-layout={layout}
    >
      {!compact && <div aria-hidden="true" className="home-signature" />}
      <div className={beside ? "flex w-full min-w-0 flex-col items-center landscape:lg:flex-1" : "contents"}>
        <div className={compact ? "w-full min-w-0 text-center" : "contents"}>
          {/* One tick for the clock, the date and the greeting. */}
          <ClockProvider showSeconds={showSeconds}>
            <motion.div
              {...entrance}
              role="timer"
              // NOT a live region. This value changes every 60s — every second when
              // seconds are shown — and `aria-live="polite"` made a screen reader
              // announce the time continuously, burying everything else on the page
              // (audit KB-24). The time stays available on demand via role="timer"
              // and the clock button's aria-label.
              aria-live="off"
              aria-atomic="true"
              className="home-clock-face flex w-full flex-col items-center justify-center"
            >
              <ClockTime size={compact ? "lg" : "xl"} showSeconds={showSeconds} />
              <DateAndWeek className="mt-4" />
              <Greeting className="mt-2" />
            </motion.div>
          </ClockProvider>
        </div>
        <div className={compact ? "w-full min-w-0" : "contents"}>
          <div className={compact ? "" : "mt-6 w-full lg:mt-10"}>
            <FamilyMembers className={compact ? "flex-wrap" : ""} />
          </div>
          {strip ? (
            <div className="mt-4 mb-4 w-full lg:mb-6">
              <TodayStrip />
            </div>
          ) : (
            <div aria-hidden="true" className="h-6 lg:h-8" />
          )}
        </div>
      </div>
      {beside && <div className={NOTE_SLOT}>{note}</div>}
    </section>
  );
}
