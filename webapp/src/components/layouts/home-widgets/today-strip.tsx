"use client";

import { useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { AlertCircle, ChevronRight } from "lucide-react";
import { TodayStripPill, useTodayStripPills } from "@/components/today-strip-pill";
import { useHomeDataContext } from "@/components/layouts/home-data-context";
import { withClock, type ClockNow } from "@/components/widgets/clock";
import type { HomeWidgetProps } from "./shared";
import { pillsThatFit } from "./pills-fit";

/** A pill drawn in em of the box's text size, so S to XL apply. */
const PILL = "max-w-full gap-[0.5em] rounded-[0.6em] px-[0.8em] py-[0.45em] [&>span]:home-body";
/** The narrowest a pill is cut to, in em: its time and the start of its title. */
const PILL_MIN_EM = 7;
/** The "+n" link: a 48px target at least, whatever the text size. */
const MORE = "inline-flex min-h-[48px] shrink-0 items-center gap-[0.2em] rounded-[0.6em] px-[0.6em] home-body font-medium text-primary/80 transition-colors hover:bg-accent/50 hover:text-primary";

function HomeTodayStripFace({ editing, now }: HomeWidgetProps & { now: ClockNow }) {
  const t = useTranslations("todayStrip");
  const tEvents = useTranslations("upcomingEvents");
  const home = useHomeDataContext();
  const { eventsLoading, eventsError } = home;
  const minute = Math.floor(now.instant.getTime() / 60_000) * 60_000;
  const pills = useTodayStripPills(home, minute);

  const root = useRef<HTMLDivElement>(null);
  const measuring = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState<number | null>(null);
  // Whether the box is tall enough for the 48px "+n": a strip at its 2-step
  // minimum is flatter than that on most screens, and shows nothing rather
  // than a link cut in half.
  const [moreFits, setMoreFits] = useState(true);
  // How wide the only pill may be beside "+n", in a box too narrow for a whole one.
  const [cutTo, setCutTo] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = root.current;
    const m = measuring.current;
    if (!el || !m || pills.length === 0) return;
    const measure = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      const gap = parseFloat(getComputedStyle(m).columnGap) || 0;
      const nodes = Array.from(m.children) as HTMLElement[];
      const widths = nodes.map((n) => n.offsetWidth);
      const moreW = moreRef.current?.offsetWidth ?? 0;
      const rowH = Math.max(moreRef.current?.offsetHeight ?? 0, ...nodes.map((n) => n.offsetHeight));
      const rows = Math.floor((height + 1 + gap) / (rowH + gap));
      // A box too flat for a row of pills shows only "+n", when it has room for that.
      let n = rows > 0 ? pillsThatFit(widths, moreW, width, rows, gap) : 0;
      // Too narrow for a whole pill and "+n": one pill with its title cut short says more than "+n" alone.
      const beside = Math.floor(width - moreW - gap);
      const cut = rows > 0 && n === 0 && beside >= PILL_MIN_EM * parseFloat(getComputedStyle(el).fontSize);
      if (cut) n = 1;
      setCutTo((prev) => (prev === (cut ? beside : null) ? prev : cut ? beside : null));
      setShown((prev) => (prev === n ? prev : n));
      // A pixel short still counts: boxes are drawn at whole pixels and may come up a pixel short of a need (stepsFor).
      const fitsMore = height >= (moreRef.current?.offsetHeight ?? 0) - 1;
      setMoreFits((prev) => (prev === fitsMore ? prev : fitsMore));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(m);
    return () => ro.disconnect();
  }, [pills]);

  const n = Math.min(shown ?? 0, pills.length);
  const more = pills.length - n;
  const moreLabel = (count: number) => tEvents("moreCount", { count });

  return (
    <div
      ref={root}
      data-testid="home-widget-todayStrip"
      data-list-shown={pills.length === 0 ? 0 : n}
      data-list-more={pills.length === 0 ? 0 : more}
      inert={editing || undefined}
      // Not role="status", as on the built-in strip: standing content.
      aria-label={t("ariaLabel")}
      className="relative flex size-full flex-wrap content-center items-center [justify-content:safe_center] gap-[0.6em] overflow-hidden text-foreground"
      style={{
        ...(shown === null && pills.length > 0 ? { visibility: "hidden" } : {}),
        ...(cutTo !== null ? { ["--strip-pill" as string]: `${cutTo}px` } : {}),
      }}
    >
      {eventsError ? (
        <span className="flex items-center gap-[0.4em] home-body font-medium text-destructive">
          <AlertCircle className="size-[1em] shrink-0" aria-hidden="true" />
          {t("loadFailed")}
        </span>
      ) : eventsLoading ? (
        <span className="home-body italic text-muted-foreground">{t("loading")}</span>
      ) : pills.length === 0 ? (
        <span className="home-body italic text-muted-foreground">{t("emptyState")}</span>
      ) : (
        <>
          {pills.slice(0, n).map((p) => (
            <TodayStripPill key={p.id} eventId={p.id} time={p.time} title={p.title} color={p.color} className={cutTo === null ? PILL : `${PILL} max-w-[var(--strip-pill)]`} />
          ))}
          {more > 0 && moreFits && (
            <Link href="/calendar" data-testid="list-more" data-home-list-more className={MORE}>
              <span>{moreLabel(more)}</span>
              <ChevronRight className="size-[1em]" aria-hidden="true" />
            </Link>
          )}
          {/* Hidden pass: every pill at its natural width, and the widest "+n". */}
          <div
            ref={measuring}
            aria-hidden
            className="pointer-events-none invisible absolute inset-x-0 top-0 flex gap-[0.6em]"
          >
            {pills.map((p) => (
              <TodayStripPill key={p.id} time={p.time} title={p.title} color={p.color} className={PILL} />
            ))}
          </div>
          <span ref={moreRef} aria-hidden className={`${MORE} pointer-events-none invisible absolute left-0 top-0`}>
            <span>{moreLabel(pills.length)}</span>
            <ChevronRight className="size-[1em]" aria-hidden="true" />
          </span>
        </>
      )}
    </div>
  );
}

/**
 * Today's strip in a box (RFC-022 §3.2): today's remaining events as pills, as
 * many whole ones as fit the box's rows, then "+n" linking to the calendar.
 * Reads Home's shared events window; no request or timer of its own.
 */
export const HomeTodayStripWidget = withClock<HomeWidgetProps>(HomeTodayStripFace);
