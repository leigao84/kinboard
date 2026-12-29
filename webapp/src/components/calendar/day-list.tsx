"use client";

import { TYPE } from "@/components/type-scale";
import { type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { addDays, differenceInMinutes, isBefore, isWithinInterval } from "date-fns";
import { Cake, CalendarDays, ChevronLeft, ChevronRight, MapPin, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty-state";
import { LoadingStatus } from "@/components/loading-status";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { useTimeFormat } from "@/hooks/use-time-format";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formatDay } from "@/lib/format-day";
import { personText } from "@/lib/person-color";
import { birthdayKeyOfEvent } from "@/lib/birthday-list";
import { dayListEntries, type DayListWhen } from "@/lib/calendar-day-list";
import type { CalendarEvent } from "@/lib/calendar-event";
import { dayTimeline, type Interval } from "@/lib/calendar-timeline";

const LOOK = {
  default: {
    list: "gap-2",
    row: "gap-3 p-3 rounded-xl",
    when: "text-sm",
    whenSub: "text-xs",
    title: TYPE.rowTitle,
    meta: "text-sm gap-x-3 gap-y-1",
    icon: "size-3.5",
    dot: "size-2",
  },
  wall: {
    list: "gap-2",
    row: "gap-4 px-4 py-2.5 rounded-xl",
    when: "text-sm",
    whenSub: "text-xs",
    title: TYPE.rowTitle,
    meta: "text-sm gap-x-4 gap-y-0.5",
    icon: "size-3.5",
    dot: "size-2.5",
  },
} as const;

export type DayListSize = keyof typeof LOOK;

/** The day's rows while its events are on their way, as on the other pages. */
export function DayListSkeleton({ rows }: { rows: number }) {
  return (
    <div className="flex flex-col gap-2" data-day-list-loading>
      <LoadingStatus />
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-14 w-full rounded-xl" aria-hidden="true" />
      ))}
    </div>
  );
}

interface Person {
  id: string;
  name: string;
  color: string;
}

interface DayEventListProps {
  day: Date;
  events: CalendarEvent[];
  people: Person[] | undefined;
  /** Now on the family's clock: what is on now, what is next, what is over. */
  now: Date;
  onOpenEvent: (event: CalendarEvent) => void;
  size?: DayListSize;
}

/** The day's events, all-day ones first. Nothing when there are none: the caller says so in its own words. */
export function DayEventList({ day, events, people, now, onOpenEvent, size = "default" }: DayEventListProps) {
  const t = useTranslations("calendar");
  const { formatTime, use24Hour } = useTimeFormat();
  const look = LOOK[size];
  const intlLocale = useIntlLocale();
  const weekdayShort = (d: Date) => d.toLocaleDateString(intlLocale, { weekday: "short" });
  const entries = dayListEntries(events, day);
  if (entries.length === 0) return null;

  const whenText = (when: DayListWhen): { main: string; sub?: string } => {
    switch (when.kind) {
      case "allDay":
        return { main: t("allDayBadge") };
      case "from":
        return { main: formatTime(when.start), sub: t("dayList.until", { time: weekdayShort(when.lastDay) }) };
      case "until":
        return { main: t("dayList.until", { time: formatTime(when.end) }) };
      case "range":
        return { main: formatTime(when.start), sub: formatTime(when.end) };
    }
  };

  return (
    <ul className={`flex flex-col ${look.list}`} data-day-list>
      {entries.map(({ event, when }) => {
        const person = event.person_id ? people?.find((p) => p.id === event.person_id) : undefined;
        const timed = when.kind !== "allDay";
        const ongoing = timed && isWithinInterval(now, { start: event.start, end: event.end });
        const over = timed && !ongoing && isBefore(event.end, now);
        const minutesUntil = timed && isBefore(now, event.start) ? differenceInMinutes(event.start, now) : 0;
        const soon = minutesUntil > 0 && minutesUntil <= 60;
        const time = whenText(when);
        const label = [
          event.title,
          time.sub && when.kind === "range" ? `${time.main} – ${time.sub}` : [time.main, time.sub].filter(Boolean).join(" "),
          person?.name,
          event.location,
          ongoing ? t("ongoingAria") : "",
        ]
          .filter(Boolean)
          .join(", ");
        return (
          <li key={event.id}>
            <button
              type="button"
              onClick={() => onOpenEvent(event)}
              aria-label={label}
              data-event-row={event.id}
              data-entry={event.id}
              className={`flex w-full min-w-0 items-start border border-border bg-card text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${look.row} ${
                ongoing ? "ring-1 ring-primary/50" : ""
              } ${over ? "opacity-60" : ""}`}
              style={{ borderLeft: `4px solid ${event.color}` }}
            >
              {/* When: sized in em so a 12-hour "11:00 AM" fits as well as "11:00". */}
              <span
                className={`shrink-0 tabular-nums leading-tight ${look.when} ${use24Hour ? "w-[4.2em]" : "w-[5em]"}`}
              >
                {/* "Ganztägig" a size smaller, so it fits without breaking inside the word. */}
                <span
                  className={`block font-bold ${timed ? "" : look.whenSub}`}
                  style={{ color: personText(event.color) }}
                >
                  {time.main}
                </span>
                {time.sub && <span className={`block text-muted-foreground ${look.whenSub}`}>{time.sub}</span>}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`flex items-start gap-1.5 break-words ${look.title}`}>
                  {event.is_waste_collection && <Trash2 className={`${look.icon} mt-1 shrink-0`} aria-hidden="true" />}
                  {birthdayKeyOfEvent(event.id) && <Cake className={`${look.icon} mt-1 shrink-0`} aria-hidden="true" />}
                  <span className="min-w-0 break-words [overflow-wrap:anywhere]">{event.title}</span>
                </span>
                {(ongoing || soon || person || event.location) && (
                  <span className={`mt-1 flex flex-wrap items-center text-muted-foreground ${look.meta}`}>
                    {ongoing && (
                      <span className="flex items-center gap-1 font-medium text-primary">
                        <span className={`${look.dot} rounded-full bg-primary`} aria-hidden="true" />
                        {t("nowBadge")}
                      </span>
                    )}
                    {soon && <span className="font-medium text-primary">{t("inMinutes", { minutes: minutesUntil })}</span>}
                    {person && (
                      <span className="flex min-w-0 items-center gap-1.5" style={{ color: personText(person.color) }}>
                        <span className={`${look.dot} shrink-0 rounded-full`} style={{ backgroundColor: person.color }} aria-hidden="true" />
                        <span className="min-w-0 break-words">{person.name}</span>
                      </span>
                    )}
                    {event.location && (
                      <span className="flex min-w-0 items-start gap-1">
                        <MapPin className={`${look.icon} mt-0.5 shrink-0`} aria-hidden="true" />
                        <span className="min-w-0 break-words [overflow-wrap:anywhere]">{event.location}</span>
                      </span>
                    )}
                  </span>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

interface DayPanelProps extends Omit<DayEventListProps, "size"> {
  /** "loading" and "error" say so; they used to say "no events" while the events were still on their way. */
  state: "loading" | "error" | "ready";
  onRetry: () => void;
  /** Whether `day` is the family's today. */
  isToday: boolean;
  /** The day's public holiday and school breaks, as badges under the date. */
  markers?: ReactNode;
  /** The next few events after an empty day. */
  upcoming: { event: CalendarEvent; date: Date }[];
  onSelectDate: (date: Date) => void;
  /** Without its own date heading: the sheet that holds it has one. */
  hideHeading?: boolean;
  onAddSlot?: (start: Date, end: Date) => void;
  /** Offered on a day without events; left out where the button is already there. */
  onAdd?: () => void;
}

/** The selected day beside or under the grid, and in the phone's day sheet. */
export function DayPanel({
  day,
  events,
  people,
  now,
  onOpenEvent,
  state,
  onRetry,
  isToday,
  markers,
  upcoming,
  onSelectDate,
  hideHeading = false,
  onAddSlot,
  onAdd,
}: DayPanelProps) {
  const t = useTranslations("calendar");
  const intlLocale = useIntlLocale();
  const { formatTime } = useTimeFormat();
  const count = state === "ready" ? dayListEntries(events, day).length : 0;

  const daySteps = (
    <div className="flex shrink-0 gap-1">
      {[-1, 1].map(step => {
        const target = addDays(day, step);
        const Icon = step < 0 ? ChevronLeft : ChevronRight;
        return (
          <Button
            key={step}
            variant="outline"
            size="icon"
            className="size-11"
            aria-label={formatDay(target, intlLocale, "dayMonthYear")}
            onClick={() => onSelectDate(target)}
          >
            <Icon className="size-4" />
          </Button>
        );
      })}
    </div>
  );

  return (
    <section aria-label={formatDay(day, intlLocale, "longWeekdayDayMonthLong")} data-day-panel>
      {hideHeading ? (
        <div className="mb-2 flex justify-end">{daySteps}</div>
      ) : (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className={TYPE.section}>{formatDay(day, intlLocale, "longWeekdayDayMonthLong")}</h2>
          <div className="flex shrink-0 items-center gap-1.5">
            {/* By the date, not by whether a day was tapped: tapping today kept it today. */}
            {isToday && <Badge variant="secondary" className="text-xs">{t("todayBadge")}</Badge>}
            {daySteps}
          </div>
        </div>
      )}
      {markers && <div className="mb-3 flex min-w-0 flex-wrap gap-1.5">{markers}</div>}

      {state === "loading" ? (
        <DayListSkeleton rows={3} />
      ) : state === "error" ? (
        <div className="flex flex-col items-start gap-2 py-4" role="alert">
          <p className="text-sm text-muted-foreground">{t("dayList.loadFailed")}</p>
          <Button size="sm" variant="outline" onClick={onRetry}>
            {t("dayList.retry")}
          </Button>
        </div>
      ) : count > 0 ? (
        <DayTimeline onAddSlot={onAddSlot} day={day} events={events} people={people} now={now} onOpenEvent={onOpenEvent} />
      ) : (
        <>
          <EmptyState
            icon={CalendarDays}
            title={t("noEventsToday")}
            description={t("noEventsHint")}
            action={onAdd && { label: t("newEventButton"), onClick: onAdd }}
            className="border-0 bg-transparent px-0 py-4 sm:px-0 sm:py-4"
          />
          {upcoming.length > 0 && (
            <div className="mt-2 border-t border-border/50 pt-4">
              <p className={`mb-3 ${TYPE.label}`}>
                {t("upcomingHeading")}
              </p>
              <ul className="flex flex-col gap-2">
                {upcoming.map(({ event, date }, idx) => (
                  <li key={`${event.id}-${idx}`}>
                    <button
                      type="button"
                      onClick={() => onSelectDate(date)}
                      aria-label={`${event.title}, ${formatDay(date, intlLocale, "weekdayDayMonth")}`}
                      className="w-full rounded-lg p-2.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      style={{ backgroundColor: `${event.color}10`, borderLeft: `2px solid ${event.color}` }}
                    >
                      <span className={`block break-words text-foreground ${TYPE.rowTitle}`}>{event.title}</span>
                      <span className={`mt-0.5 block ${TYPE.meta}`}>
                        {formatDay(date, intlLocale, "weekdayDayMonth")}
                        {!event.allDay && ` · ${formatTime(event.start)}`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function DayTimeline({
  day, events, people, now, onOpenEvent, onAddSlot,
}: DayEventListProps & Pick<DayPanelProps, "onAddSlot">) {
  const { formatTime, use24Hour } = useTimeFormat();
  const t = useTranslations("calendar");
  const { allDay, placements, hours, lines, gaps, overlaps } = dayTimeline(events, day);
  const at = (minute: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minute);
  const range = ({ from, to }: Interval) => `${formatTime(at(from))}–${formatTime(at(to))}`;
  const line = (minute: number) => lines.indexOf(minute) + 1;
  const span = ({ from, to }: Interval) => `${line(from)} / ${line(to)}`;
  // Each boundary gets a grid line. Tracks grow for short events and wrapped titles
  // so adjacent cards never cover each other, even with larger text settings.
  const tracks = lines.slice(1).map((end, i) => `minmax(${end - lines[i]}px, auto)`).join(" ");
  const columns = Math.max(1, ...placements.map(p => Math.round(1 / p.width)));

  return (
    <>
      {allDay.some(e => birthdayKeyOfEvent(e.id)) && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {allDay.filter(e => birthdayKeyOfEvent(e.id)).map(event => (
            <button
              key={event.id}
              type="button"
              data-event-row={event.id}
              data-entry={event.id}
              className="flex min-h-9 min-w-0 items-center gap-1.5 rounded-lg bg-secondary px-2 text-left text-sm"
              onClick={() => onOpenEvent(event)}
            >
              <Cake aria-hidden="true" className="size-4 shrink-0" />
              <span className="[overflow-wrap:anywhere]">{event.title}</span>
            </button>
          ))}
        </div>
      )}
      {allDay.length > 0 && (
        <DayEventList day={day} events={allDay.filter(e => !birthdayKeyOfEvent(e.id))} people={people} now={now} onOpenEvent={onOpenEvent} />
      )}
      {placements.length > 0 && (
        <div data-day-timeline>
          <div className="my-3 flex flex-wrap justify-between gap-2 text-xs font-medium tabular-nums">
            {overlaps.map(o => (
              <span key={o.from} className="rounded-md bg-amber-500/15 px-2 py-1 text-foreground">
                {t("dayList.overlap", { time: range(o) })}
              </span>
            ))}
            {gaps.length > 0 && (
              <span className="py-1 text-primary">{t("dayList.free", { time: range(gaps[0]) })}</span>
            )}
          </div>
          <div className="overflow-x-auto pt-2">
            <div
              className="grid grid-cols-[minmax(0,1fr)]"
              style={{
                gridTemplateRows: tracks,
                marginLeft: use24Hour ? "2.75rem" : "4.5rem",
                minWidth: columns > 2 ? `${columns * 8}rem` : undefined,
              }}
            >
              {hours.map(h => (
                <div key={h} aria-hidden="true" className="relative col-start-1 border-t border-border/70" style={{ gridRow: line(h) }}>
                  <span className="absolute right-full top-0 -translate-y-1/2 whitespace-nowrap pr-2 text-xs tabular-nums text-muted-foreground">
                    {formatTime(at(h))}
                  </span>
                </div>
              ))}
              {placements.map(({ event: slot, left, width }) => {
                const event = slot.original;
                const person = people?.find(p => p.id === event.person_id);
                const ongoing = event.start <= now && now < event.end;
                const minutes = differenceInMinutes(event.start, now);
                return (
                  <button
                    key={event.id}
                    type="button"
                    data-event-row={event.id}
                    data-entry={event.id}
                    aria-current={ongoing ? "time" : undefined}
                    className="relative col-start-1 my-0.5 flex min-h-11 min-w-0 flex-col items-start justify-center rounded-xl border-l-4 px-2 py-1.5 text-left [overflow-wrap:anywhere] hover:brightness-110 focus-visible:outline-ring"
                    style={{
                      gridRow: span(slot),
                      marginLeft: `${left * 100}%`,
                      width: `calc(${width * 100}% - 3px)`,
                      borderColor: event.color,
                      backgroundColor: `color-mix(in srgb, ${event.color} 14%, hsl(var(--card)))`,
                    }}
                    onClick={() => onOpenEvent(event)}
                  >
                    <span className="text-xs font-medium tabular-nums" style={{ color: personText(event.color) }}>
                      {range(slot)}
                    </span>
                    <span className="text-sm font-semibold leading-tight">{event.title}</span>
                    <span className="text-xs text-muted-foreground">
                      {[person?.name, event.location].filter(Boolean).join(" · ")}
                    </span>
                    {ongoing && <span className="schedule-status">{t("nowBadge")}</span>}
                    {!ongoing && minutes > 0 && minutes <= 60 && (
                      <span className="schedule-status">{t("inMinutes", { minutes })}</span>
                    )}
                  </button>
                );
              })}
              {gaps.filter(g => g.to - g.from >= 15).map(gap => (
                <button
                  key={gap.from}
                  type="button"
                  disabled={!onAddSlot}
                  className="relative col-start-1 my-1 min-h-11 rounded-lg border border-dashed border-primary/30 text-xs text-primary enabled:hover:bg-primary/10"
                  style={{ gridRow: span(gap) }}
                  onClick={() => onAddSlot?.(at(gap.from), at(Math.min(gap.to, gap.from + 60)))}
                >
                  {onAddSlot && "＋ "}{t("dayList.free", { time: range(gap) })}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
