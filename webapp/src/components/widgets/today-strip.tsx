"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { useEntrance } from "@/hooks/use-entrance";
import { useTranslations } from "next-intl";
import { AlertCircle, ChevronDown } from "lucide-react";
import { usePeople } from "@/hooks";
import { useHomeEvents } from "@/hooks/use-home-data";
import { useMinuteClock } from "@/hooks/use-minute-clock";
import { MINUTE_MS } from "@/lib/minute-clock";
import { pillsThatFit } from "@/components/layouts/home-widgets/pills-fit";
import { TodayStripPill, useTodayStripPills } from "@/components/today-strip-pill";

export function TodayStrip() {
  const t = useTranslations("todayStrip");
  const { data: events, isError, isLoading, today, zone } = useHomeEvents();
  const { data: people } = usePeople();
  const minute = useMinuteClock() * MINUTE_MS;
  const entrance = useEntrance({ y: 6, duration: 0.18 });
  const pills = useTodayStripPills({ events, people, today, zone }, minute);

  return (
    <motion.div
      {...entrance}
      role="group"
      data-testid="today-strip"
      // As tall on every day and while loading as with entries: the cards
      // below moved by the difference just as somebody reached for one.
      className="relative flex min-h-[56px] w-full items-center justify-center py-1"
      // Not role="status": this is standing content, not an async status
      // message, and announcing the whole strip on every event edit is noise.
      aria-label={t("ariaLabel")}
    >
      {/* "Nothing on today" is only true if we actually managed to ask. When the
          backend was failing, this rendered its confident empty copy on the wall
          and a family reading it would believe the day was clear (audit KB-05).
          Error and loading now say what they are instead. */}
      {isError ? (
        <span className="mx-auto flex items-center gap-2 text-sm font-medium text-destructive">
          <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
          {t("loadFailed")}
        </span>
      ) : isLoading ? (
        <span className="mx-auto text-sm italic text-muted-foreground">
          {t("loading")}
        </span>
      ) : pills.length > 0 ? (
        <DayEntries key={today} pills={pills} />
      ) : (
        <span className="mx-auto text-sm italic text-muted-foreground">
          {t("emptyState")}
        </span>
      )}
    </motion.div>
  );
}

const MORE = "inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center gap-1 rounded-xl bg-primary/10 px-3 text-sm font-semibold text-primary";

function DayEntries({ pills }: { pills: ReturnType<typeof useTodayStripPills> }) {
  const t = useTranslations("todayStrip");
  const extraId = useId();
  const measure = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(1);
  const [expanded, setExpanded] = useState(false);

  // The next appointment stays in view, even when its title needs ellipsis.
  // Reserve a real touch target instead of cutting through the next entry.
  useLayoutEffect(() => {
    const row = measure.current;
    if (!row) return;
    const entries = Array.from(row.children) as HTMLElement[];
    const more = entries.pop()!;
    const fit = () => {
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const widths = entries.map((el) => el.offsetWidth);
      setShown(Math.max(1, pillsThatFit(widths, more.offsetWidth, row.clientWidth, 1, gap)));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    observer.observe(more);
    for (const entry of entries) observer.observe(entry);
    return () => observer.disconnect();
  }, [pills]);

  const extra = pills.slice(shown);
  const item = (p: (typeof pills)[number]) => (
    <TodayStripPill key={p.id} eventId={p.id} time={p.time} title={p.title} color={p.color} className="min-w-0 shrink" />
  );
  return (
    <div className="relative w-full min-w-0">
      <div className="flex items-center justify-center gap-2 sm:gap-3">
        {pills.slice(0, shown).map(item)}
        {extra.length > 0 && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={extraId}
            aria-label={expanded ? t("collapse") : t("showMore", { count: extra.length })}
            onClick={() => setExpanded(!expanded)}
            className={`${MORE} transition-colors hover:bg-primary/20 focus-visible:outline-2 focus-visible:outline-ring`}
          >
            +{extra.length} <ChevronDown className={expanded ? "size-4 rotate-180" : "size-4"} aria-hidden />
          </button>
        )}
      </div>
      <div id={extraId} hidden={!expanded || !extra.length}>
        <div className="mt-2 flex flex-wrap justify-center gap-2 sm:gap-3">{expanded && extra.map(item)}</div>
      </div>
      <div ref={measure} aria-hidden className="pointer-events-none invisible absolute inset-x-0 top-0 flex h-0 gap-2 overflow-hidden sm:gap-3">
        {pills.map((p) => <TodayStripPill key={p.id} time={p.time} title={p.title} color={p.color} />)}
        <span className={MORE}>+{pills.length} <ChevronDown className="size-4" /></span>
      </div>
    </div>
  );
}
