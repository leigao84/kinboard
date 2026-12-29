"use client";

import { useMemo } from "react";
import { Trash2, Recycle, Newspaper, Leaf, Package, ChevronRight } from "lucide-react";
import { format, differenceInCalendarDays } from "date-fns";
import { eventLocalRange } from "@/lib/all-day";
import { personText, personTint } from "@/lib/person-color";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import Link from "next/link";
import { useHomeEvents } from "@/hooks/use-home-data";
import { useCalendars } from "@/hooks/use-queries";
import { useWasteWords } from "@/hooks/use-waste-words";
import type { WasteWords } from "@/lib/waste-words";
import { WidgetCard, WidgetLoadFailed } from "@/components/widget-card";
import type { LucideIcon } from "lucide-react";
import type { Event } from "@/types/database";
import { useTimeFormat } from "@/hooks/use-time-format";

// Waste bin types: keywords match against calendar event titles, and display
// labels are resolved
// per-locale via t("wasteCollectionWidget.types.{id}").
import { readWasteTitle, type WasteTypeId } from "@/lib/waste-types";
import { useDateFnsLocale, useIntlLocale } from "@/hooks/use-intl-locale";
import { formatDay } from "@/lib/format-day";

/**
 * How each bin looks. The keywords that decide *which* bin an entry is now
 * live in @/lib/waste-types, so the widget and the API cannot disagree about
 * whether Thursday is paper day.
 */
export const WASTE_PRESENTATION: Record<WasteTypeId, { icon: LucideIcon; color: string; bgColor: string }> = {
  rest: { icon: Trash2, color: "#6b7280", bgColor: "#6b728015" },
  bio: { icon: Leaf, color: "#22c55e", bgColor: "#22c55e15" },
  paper: { icon: Newspaper, color: "#3b82f6", bgColor: "#3b82f615" },
  recyclable: { icon: Recycle, color: "#eab308", bgColor: "#eab30815" },
  packaging: { icon: Package, color: "#f97316", bgColor: "#f9731615" },
};

/** An entry on a waste calendar that goes by its own title. */
const OTHER_PRESENTATION = WASTE_PRESENTATION.rest;

export interface WasteCollection {
  id: string;
  title: string;
  date: Date;
  /** Null: the entry names a bin the app does not know, so it goes by its own title. */
  type: WasteTypeId | null;
  daysUntil: number;
}

type WasteEvent = Event & { calendar?: { is_waste_collection?: boolean | null } | null };

/**
 * The next collection of each bin from Home's events, soonest first: one
 * entry per bin type, today's or later. `today` is a `useToday()` value.
 * Shared by the Home card and Home's waste collection box.
 *
 * With a calendar marked as the waste calendar (`hasWasteCalendar`), only its
 * events count, as for the Integration API, and all of them do: one that
 * names no known bin, or another one beside those it knows, is listed under
 * its own title. Without one, any event whose title names a bin counts.
 * `words` are the family's own for its bins (useWasteWords).
 */
export function wasteCollections(
  events: readonly WasteEvent[] | null | undefined,
  today: number,
  zone: string | undefined,
  hasWasteCalendar: boolean,
  words: WasteWords = {},
): WasteCollection[] {
  if (!events) return [];

  const results: WasteCollection[] = [];

  for (const event of events) {
    if (hasWasteCalendar && !event.calendar?.is_waste_collection) continue;
    const { types: known, other } = readWasteTitle(event.title, words);
    const types: (WasteTypeId | null)[] = [...known];
    if (hasWasteCalendar && (other || known.length === 0)) types.push(null);

    // On the family's clock (#700); an all-day collection on its own date.
    const date = eventLocalRange(event, zone).start;
    const daysUntil = differenceInCalendarDays(date, today);

    // Only show future or today events
    if (daysUntil >= 0) {
      for (const type of types) results.push({ id: `${event.id}:${type ?? ""}`, title: event.title, date, type, daysUntil });
    }
  }

  // Sort by date, deduplicate by waste type (keep earliest)
  results.sort((a, b) => a.date.getTime() - b.date.getTime());
  const seen = new Set<string>();
  return results.filter((r) => {
    const key = r.type ?? `title:${r.title.trim().toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Whether the family marked a calendar as its waste calendar. */
export function useHasWasteCalendar(): boolean {
  const { data: calendars } = useCalendars();
  return calendars?.some((calendar) => calendar.is_waste_collection) ?? false;
}

export const wastePresentation = (type: WasteTypeId | null) => (type ? WASTE_PRESENTATION[type] : OTHER_PRESENTATION);

/** Each bin's name in the UI language. */
export function useWasteLabels(): Record<WasteTypeId, string> {
  const t = useTranslations("wasteCollectionWidget");
  return {
    rest: t("types.rest"),
    bio: t("types.bio"),
    paper: t("types.paper"),
    recyclable: t("types.recyclable"),
    packaging: t("types.packaging"),
  };
}

/** "Today", "Tomorrow", "Thursday" or "Thu, 4. Dec": when a bin goes out. */
export function useWasteDayLabel() {
  const t = useTranslations("wasteCollectionWidget");
  const dateLocale = useDateFnsLocale();
  const intlLocale = useIntlLocale();
  // `daysUntil` counts the family's days (wasteCollections), so it says
  // today and tomorrow, not this device's calendar.
  return (date: Date, daysUntil: number) => {
    if (daysUntil === 0) return t("today");
    if (daysUntil === 1) return t("tomorrow");
    if (daysUntil <= 6) return format(date, "EEEE", { locale: dateLocale });
    return formatDay(date, intlLocale, "weekdayDayMonth");
  };
}

function WasteCollectionSkeleton() {
  const t = useTranslations("wasteCollectionWidget");
  return (
    <Card aria-label={t("loadingAria")} aria-busy="true">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <Skeleton className="size-5 rounded" />
          <Skeleton className="h-5 w-28" />
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Skeleton className="h-14 rounded-xl" />
        <Skeleton className="h-14 rounded-xl" />
      </CardContent>
    </Card>
  );
}

interface WasteCollectionWidgetProps {
  maxItems?: number;
  className?: string;
}

export function WasteCollectionWidget({
  maxItems = 4,
  className = "",
}: WasteCollectionWidgetProps) {
  const { formatTime } = useTimeFormat();
  const t = useTranslations("wasteCollectionWidget");
  const wasteLabels = useWasteLabels();
  const formatDayLabel = useWasteDayLabel();

  // Look ahead 14 days for waste collection events: Home's shared events
  // window, the Events widget's request rather than one of its own. `today`
  // re-renders at midnight, so the window and daysUntil follow the day.
  const { today, zone, data: events, isLoading, isError } = useHomeEvents();

  // Filter and transform waste collection events
  const hasWasteCalendar = useHasWasteCalendar();
  const words = useWasteWords();
  const wasteEvents = useMemo(
    () => wasteCollections(events, today, zone, hasWasteCalendar, words).slice(0, maxItems),
    [events, maxItems, today, zone, hasWasteCalendar, words],
  );

  if (isLoading) {
    return <WasteCollectionSkeleton />;
  }

  // Without the events there is no telling which bins go out: say so rather
  // than drop the card as if no collection were due.
  if (isError && !events) {
    return <WidgetLoadFailed icon={Trash2} title={t("title")} message={t("errorMessage")} className={className} />;
  }

  // Don't render if no waste collection events found
  if (wasteEvents.length === 0) {
    return null;
  }

  return (
    <div>
      <WidgetCard
        icon={Trash2}
        title={t("title")}
        headerRight={
          <Link href="/calendar" className="rounded-lg p-1 transition-colors hover:bg-accent/50" aria-label={t("calendarTooltip")}>
            <ChevronRight className="size-4 text-muted-foreground" />
          </Link>
        }
        className={`h-full ${className}`}
      >
        <div className="flex flex-col gap-2">
          {wasteEvents.map((event) => {
            const presentation = wastePresentation(event.type);
            const label = event.type ? wasteLabels[event.type] : event.title;
            const Icon = presentation.icon;
            const isUrgent = event.daysUntil <= 1;
            return (
              <div
                key={event.id}
                className="flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 elev-sm"
                style={isUrgent ? { borderLeft: `4px solid ${presentation.color}` } : undefined}
                aria-label={t("itemAria", { label, when: formatDayLabel(event.date, event.daysUntil) })}
              >
                <span className="shrink-0 rounded-lg p-2" style={{ backgroundColor: personTint(presentation.color, 84), color: personText(presentation.color) }}>
                  <Icon className="size-4" strokeWidth={1.75} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{label}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {formatDayLabel(event.date, event.daysUntil)}
                    {event.date.getHours() > 0 && ` ${formatTime(event.date)}`}
                  </p>
                </div>
                {isUrgent ? (
                  <Badge variant="warning" className="shrink-0">{event.daysUntil === 0 ? t("todayBadge") : t("tomorrowBadge")}</Badge>
                ) : (
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{t("daysSuffix", { count: event.daysUntil })}</span>
                )}
              </div>
            );
          })}
        </div>
      </WidgetCard>
    </div>
  );
}
