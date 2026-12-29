"use client";

import { useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { AlertCircle, CalendarDays, CookingPot, GraduationCap, Moon, SquareCheck, Sun, Sunrise, Sunset, Thermometer, Trash2, Umbrella, type LucideIcon } from "lucide-react";
import { useEm } from "@/components/layouts/home-widgets/rest-shared";
import { useHeadEm } from "@/components/layouts/home-widgets/frame";
import { usePrepTimeLabel } from "@/components/widgets/meal-plan-widget";
import { useWasteLabels } from "@/components/widgets/waste-collection-widget";
import { PersonAvatar } from "@/components/person-avatar";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import type { DayCardState } from "@/hooks/use-day-card";
import { useTimeFormat } from "@/hooks/use-time-format";
import { LINES, type BigItem, type DayCard, type DayItem, type DayPerson, type DayTab } from "@/lib/day-card";
import { cn } from "@/lib/utils";

/**
 * The day card's inside, for the built-in Home (widgets/day-card-widget.tsx)
 * and a box of a designed one (layouts/home-widgets/day-card.tsx): the tabs,
 * two large items and up to three short lines. All sizes are in em of the
 * card's text and 48px targets.
 *
 * Every part has a height of its own whatever is in it, text is cut rather
 * than wrapped into another line, and an empty place stays: the card is as
 * tall in the morning as at night, while loading and after a failure, so
 * nothing on Home moves when its content changes.
 */

const TABS: readonly DayTab[] = ["morning", "afternoon", "evening"];
/** Below this many em the tabs go under the title and the lines under the two items. */
const NARROW_EM = 34;
/** A line's height, px: each is a target. */
const LINE_PX = 48;

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50";

export function dayCardIcon(tab: DayTab, quiet: boolean): LucideIcon {
  if (quiet) return Moon;
  return tab === "morning" ? Sunrise : tab === "afternoon" ? Sun : Sunset;
}

/** The title: the card's, or while it is loading the part of the day. */
export function useDayCardTitle({ card, now }: Pick<DayCardState, "card" | "now">): string {
  const t = useTranslations("dayCard");
  return card ? t(`titles.${card.title}`) : t(`tabs.${now}`);
}

/** Whether the card is too narrow for three columns, from its width and its text. */
export function useDayCardNarrow(ref: RefObject<HTMLElement | null>): boolean {
  const em = Math.max(useEm(ref), useHeadEm(ref));
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width !== null && width < NARROW_EM * em;
}

export function DayCardTabs({ state: { card, now, pick }, wide }: { state: DayCardState; wide?: boolean }) {
  const t = useTranslations("dayCard");
  return (
    <SegmentedControl
      aria-label={t("tabsLabel")}
      value={card?.tab ?? now}
      onValueChange={(tab) => pick(tab as DayTab)}
      className={cn("h-12 shrink-0 rounded-2xl bg-primary/[0.08] p-0", wide && "flex w-full")}
    >
      {TABS.map((tab) => (
        <SegmentedControlItem
          key={tab}
          value={tab}
          // The whole 48px are the target; the light pill inside it is 4px smaller all round.
          className={cn(
            "h-12 min-w-12 rounded-2xl border-4 border-transparent bg-clip-padding px-[0.75em] py-0 text-[0.8em] leading-none data-[state=on]:text-primary data-[state=on]:shadow-none dark:data-[state=on]:bg-primary/25 dark:data-[state=on]:text-foreground",
            wide && "flex-1 px-1",
          )}
        >
          {t(`tabs.${tab}`)}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}

export interface DayCardDetail {
  /** The line under each large item. */
  sub: boolean;
  /** Short lines, LINES at most. */
  lines: number;
}

/** What an item leads to; the weather leads nowhere from here. */
function hrefOf(item: DayItem): string | null {
  switch (item.kind) {
    case "school": return "/schedule";
    case "event": return `/calendar?event=${encodeURIComponent(item.id)}`;
    case "dinner": return `/meals?meal=${encodeURIComponent(item.id)}`;
    case "waste": return "/calendar";
    case "todos": return "/todos";
    default: return null;
  }
}

/** The items in words. */
function useDayWords(card: DayCard | null) {
  const t = useTranslations("dayCard");
  const { formatTime, formatWallClock } = useTimeFormat();
  const prepTimeLabel = usePrepTimeLabel();
  const wasteLabels = useWasteLabels();
  // The evening has today and tomorrow on one card: there an item says that it is tomorrow's.
  const both = card?.title === "evening";

  const big = (item: BigItem): { lead: string; name?: boolean; people: DayPerson[]; what: string; sub: string } => {
    if (item.kind === "dinner") {
      return { lead: item.title, name: true, people: [], what: t("dinner"), sub: item.minutes ? t("cookingTime", { time: prepTimeLabel(item.minutes) }) : "" };
    }
    if (item.kind === "event" && item.allDay) {
      return { lead: item.title, name: true, people: item.person ? [item.person] : [], what: both && item.tomorrow ? t("tomorrow") : t("allDay"), sub: item.person?.name ?? "" };
    }
    if (item.kind === "event") {
      const sub = item.minutesAway !== null ? t("inMinutes", { count: item.minutesAway }) : item.person?.name;
      return {
        lead: formatTime(item.start),
        people: item.person ? [item.person] : [],
        what: item.title,
        sub: [both && item.tomorrow && t("tomorrow"), sub].filter(Boolean).join(" · "),
      };
    }
    const alone = item.children.length + item.later.length === 1;
    const pack = item.pack.map((p) => (alone ? p.items.join(", ") : `${p.name}: ${p.items.join(", ")}`)).join(" · ");
    return {
      lead: formatWallClock(item.time),
      people: [...item.children, ...item.later.map((l) => l.child)],
      what: both ? t("schoolTomorrow") : t("school"),
      sub: [...item.later.map((l) => t("later", { name: l.child.name, time: formatWallClock(l.time) })), pack && t("pack", { items: pack })].filter(Boolean).join(" · "),
    };
  };

  const line = (item: DayItem): { icon: LucideIcon; strong: string; rest: string } => {
    switch (item.kind) {
      case "school":
        return { icon: GraduationCap, strong: formatWallClock(item.time), rest: [t("school"), ...item.children.map((c) => c.name)].join(", ") };
      case "event": {
        const tomorrow = both && item.tomorrow;
        if (item.allDay) {
          return { icon: CalendarDays, strong: item.title, rest: [tomorrow ? t("tomorrow") : t("allDay"), item.person?.name].filter(Boolean).join(", ") };
        }
        const time = formatTime(item.start);
        return { icon: CalendarDays, strong: tomorrow ? t("tomorrowAt", { time }) : time, rest: [item.title, item.person?.name].filter(Boolean).join(", ") };
      }
      case "dinner":
        return { icon: CookingPot, strong: item.title, rest: t("forDinner") };
      case "waste": {
        const names = [...new Set(item.bins.map((b) => (b.type ? wasteLabels[b.type] : b.title)))];
        const count = names.length;
        return {
          icon: Trash2,
          strong: names.join(", "),
          rest: item.when === "today" ? t("waste.today", { count }) : item.when === "tonight" ? t("waste.tonight") : t("waste.tomorrow", { count }),
        };
      }
      case "rain":
        return { icon: Umbrella, strong: item.at ? t("rainFrom", { time: formatTime(item.at) }) : t("rainNow"), rest: t("rainLikely") };
      case "temperatures":
        return { icon: Thermometer, strong: t("temperatures", { min: item.min, max: item.max }), rest: item.sky ? t(`sky.${item.sky}`) : "" };
      case "todos":
        return { icon: SquareCheck, strong: t("todos", { count: item.count }), rest: t("todosOpen", { count: item.count }) };
    }
  };
  return { big, line };
}

/** Up to how many characters a dish or a whole day's appointment is drawn on one large line; longer ones take two smaller ones. */
const SHORT_NAME = 12;

function Big({ words, href, narrow, quiet, sub, className }: {
  words: ReturnType<ReturnType<typeof useDayWords>["big"]>;
  href: string;
  narrow: boolean;
  quiet: boolean;
  sub: boolean;
  className?: string;
}) {
  const longName = words.name && words.lead.length > SHORT_NAME;
  return (
    <Link href={href} prefetch={false} data-day-big className={cn("block min-w-0 rounded-xl transition-colors hover:bg-accent/50", FOCUS, className)}>
      <span className={cn("flex items-center font-semibold tabular-nums", narrow ? "h-[2.2em]" : "h-[2.5em]", quiet ? "text-foreground/75" : "text-primary")}>
        <span
          className={cn(
            "min-w-0",
            longName ? "line-clamp-2 leading-[1.1] [overflow-wrap:anywhere]" : "truncate leading-[1.2]",
            longName ? (narrow ? "text-[1em]" : "text-[1.15em]") : words.name ? (narrow ? "text-[1.3em]" : "text-[1.95em]") : narrow ? "text-[1.65em]" : quiet ? "text-[1.95em]" : "text-[2.3em]",
          )}
        >
          {words.lead}
        </span>
      </span>
      <span className={cn("flex items-center gap-[0.35em] font-semibold", narrow ? "h-[2.5em]" : "h-[1.6em]")}>
        {words.people.slice(0, 4).map((p) => (
          <PersonAvatar key={p.id} name={p.name} color={p.color || "#6b7280"} avatarUrl={p.avatar_url} size="1.4em" />
        ))}
        <span className={cn("min-w-0 text-[0.95em] leading-tight", narrow ? "line-clamp-2 [overflow-wrap:anywhere]" : "truncate")}>{words.what}</span>
      </span>
      {sub && (
        <span className={cn("mt-[0.2em] block overflow-hidden text-muted-foreground", narrow ? "h-[3.2em]" : "h-[2.4em]")}>
          <span className={cn("text-[0.8em] leading-[1.3] [overflow-wrap:anywhere]", narrow ? "line-clamp-3" : "line-clamp-2")}>{words.sub}</span>
        </span>
      )}
    </Link>
  );
}

function Line({ icon: Icon, href, children, tone }: { icon: LucideIcon; href?: string | null; children: ReactNode; tone?: "failed" }) {
  const inner = (
    <>
      <Icon className={cn("size-[1.1em] shrink-0", tone ? "text-destructive" : "text-primary")} strokeWidth={1.75} aria-hidden="true" />
      <span className="min-w-0 truncate text-[0.85em] text-muted-foreground">{children}</span>
    </>
  );
  const row = "flex h-12 min-w-0 items-center gap-[0.6em]";
  return (
    <li>
      {href ? <Link href={href} prefetch={false} className={cn(row, "rounded-xl transition-colors hover:bg-accent/50", FOCUS)}>{inner}</Link> : <div className={row}>{inner}</div>}
    </li>
  );
}

const BAR = "block rounded-md bg-muted animate-pulse";

export function DayCardBody({ state: { card, failed }, narrow, detail }: { state: DayCardState; narrow: boolean; detail: DayCardDetail }) {
  const t = useTranslations("dayCard");
  const words = useDayWords(card);

  const failure = failed.length > 0 ? t("notLoaded", { sources: failed.map((f) => t(`sources.${f}`)).join(", ") }) : null;
  const items = card?.lines ?? [];
  // The weather alone takes no line from the day: it is named where one is free.
  const failureFirst = failed.some((f) => f !== "weather");
  const nothing = !!card && card.big.length === 0 && items.length === 0;
  // Without the appointments or the timetable there is no telling that there are none.
  const dayUnknown = failed.some((f) => f === "events" || f === "people" || f === "schedule");
  // Said where the large items would be when there are none, else on the first line.
  const failureSaid = failureFirst && card?.big.length === 0 && (nothing || dayUnknown);
  const failureLine = failureFirst && !failureSaid && !!card;
  const lines = items.slice(0, Math.max(0, Math.min(detail.lines, LINES) - (failureLine ? 1 : 0)));
  const tomorrow = card?.title === "tomorrowMorning" || card?.title === "tomorrow" || card?.title === "tomorrowAfternoon";
  const says = failureSaid ? failure : nothing ? t(tomorrow ? "emptyTomorrow" : "empty") : t("noAppointments");
  const second = cn("border-l border-border", narrow ? "pl-[0.8em]" : "pl-[1.2em]");
  const height = narrow ? (detail.sub ? "h-[8.1em]" : "h-[4.7em]") : detail.sub ? "h-[6.7em]" : "h-[4.1em]";

  return (
    <div
      data-testid="day-card-body"
      data-lines={detail.lines}
      data-sub={detail.sub}
      aria-busy={!card || undefined}
      className={cn("grid shrink-0", narrow ? "grid-cols-2" : detail.lines > 0 ? "grid-cols-[1fr_1fr_1.15fr] gap-x-[1.2em]" : "grid-cols-2 gap-x-[1.2em]")}
    >
      {!card ? (
        [0, 1].map((n) => (
          <div key={n} className={cn("min-w-0", n === 1 && second)}>
            <div className={height}>
            <span className={cn(BAR, "mt-[0.4em] h-[1.7em] w-[5em] max-w-full")} />
            <span className={cn(BAR, "mt-[0.6em] h-[1em] w-[7em] max-w-full")} />
            </div>
          </div>
        ))
      ) : card.big.length === 0 ? (
        <p className={cn("col-span-2 flex items-center gap-[0.5em] text-muted-foreground", height)} data-day-says>
          <span className="line-clamp-3 text-[0.95em]">{says}</span>
        </p>
      ) : (
        card.big.map((item, n) => (
          <div key={item.key} className={cn("min-w-0", card.big.length === 1 && "col-span-2", n === 1 && second, n === 0 && narrow && card.big.length > 1 && "pr-[0.5em]")}>
            <Big words={words.big(item)} href={hrefOf(item)!} narrow={narrow} quiet={card.quiet} sub={detail.sub} className={height} />
          </div>
        ))
      )}
      {detail.lines > 0 && (
        <ul
          className={cn("min-w-0", narrow ? "col-span-2 mt-[0.5em] border-t border-border pt-[0.3em]" : "border-l border-border pl-[1.2em]")}
          style={{ minHeight: `calc(${detail.lines * LINE_PX}px + ${narrow ? "0.3em + 1px" : "0px"})` }}
        >
          {!card && Array.from({ length: detail.lines }, (_, n) => <li key={n} className="flex h-12 items-center"><span className={cn(BAR, "h-[0.9em] w-[11em] max-w-full")} /></li>)}
          {failureLine && <Line icon={AlertCircle} tone="failed">{failure}</Line>}
          {lines.map((item) => {
            const { icon, strong, rest } = words.line(item);
            return <Line key={item.key} icon={icon} href={hrefOf(item)}><b className="font-semibold text-foreground">{strong}</b>{rest && ` ${rest}`}</Line>;
          })}
          {card && failure && !failureFirst && lines.length < detail.lines && <Line icon={AlertCircle} tone="failed">{failure}</Line>}
        </ul>
      )}
    </div>
  );
}
