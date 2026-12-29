"use client";

import { TYPE } from "@/components/type-scale";
import { Backpack, Clock, PartyPopper } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { ChecklistItem } from "@/components/checklist-item";
import { personOn, personText, personTint } from "@/lib/person-color";
import { cellKind, type PeriodRow } from "@/lib/timetable";
import { takingPlace, type DayLesson } from "@/lib/timetable-day";
import { LessonMark, LessonName } from "@/components/schedule/lesson-mark";
import type { SchoolDayStatus } from "@/lib/school-day-rule";
import type { SubjectStyle } from "@/hooks/use-subject-style";
import { cn } from "@/lib/utils";

/*
  The timetable page's two views of a child's school week, drawn the way the
  room screen draws a room: rounded tiles on a card, the thing that matters
  now leading, nothing that only decorates.

    FocusDay   the day the page leads with (today, or after school the next
               school day): its lessons as tiles, the current one marked,
               and what goes in the bag beside them, as tick boxes.
    WeekView   the week: a grid from `md`, one card per day on a phone.

  `wall` is the portrait kitchen panel (1080×1920): bigger type and taller
  targets, read from two metres away. The data is the page's; these only
  draw it.
*/

/** A lesson in the week is a button: a ring for the keyboard, a shade under the pointer. */
const LESSON_FOCUS =
  "transition-shadow enabled:hover:elev-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

export interface FocusDayProps {
  wall: boolean;
  /** "Heute, Dienstag", "Morgen, Mittwoch", "Nächster Schultag: …". */
  title: string;
  /** The day shown, YYYY-MM-DD. */
  date: string;
  /** Today, or the next school day. */
  kind: "today" | "next";
  rows: PeriodRow[];
  lessons: DayLesson[];
  /** The period running now; only when `kind` is today. */
  currentPeriod: number | null;
  /** Now on the family's clock, "HH:MM": lessons already over are dimmed. */
  now: string;
  style: SubjectStyle;
  formatTime: (hhmm: string) => string;
  packHeading: string;
  pack: { subject: string; items: string[] }[];
  packed: ReadonlySet<string>;
  onTogglePacked: (key: string) => void;
}

/**
 * The time gutter fits the clock's own longest time and never wraps:
 * "10:45" in 24-hour time, "10:45 AM" in 12-hour time (about 62 px at
 * 14 px), "10:45 vorm." in German 12-hour time (about 76 px).
 */
function timeColumn(formatTime: (hhmm: string) => string, narrow: string): string {
  const longest = formatTime("10:45").length;
  return cn("shrink-0 whitespace-nowrap tabular-nums", longest > 8 ? "w-20" : longest > 5 ? "w-[4.5rem]" : narrow);
}

export function FocusDay({
  wall,
  title,
  date,
  kind,
  rows,
  lessons,
  currentPeriod,
  now,
  style,
  formatTime,
  packHeading,
  pack,
  packed,
  onTogglePacked,
}: FocusDayProps) {
  const t = useTranslations("schedule");
  const items = pack.flatMap((p) => p.items.map((item) => ({ subject: p.subject, item, key: `${p.subject}:${item}` })));
  const packedCount = items.filter((i) => packed.has(i.key)).length;
  const dayRows = rows.filter((r) => cellKind(lessons, r) !== "none");
  const timeCol = timeColumn(formatTime, "w-14");

  return (
    <section
      aria-labelledby="focus-day-title"
      data-focus-day={date}
      data-focus-kind={kind}
      className={cn("grid gap-4", wall ? "grid-cols-[3fr_2fr] gap-6" : "md:grid-cols-[3fr_2fr] lg:col-start-2 lg:row-start-1 lg:grid-cols-1")}
    >
      {/* The day's lessons */}
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-border/50 px-4 py-3">
          <h2
            id="focus-day-title"
            className={TYPE.section}
            {...(kind === "next" ? { "data-next-school-day": date } : {})}
          >
            {title}
          </h2>
          <Badge variant="outline" className="shrink-0">
            {t("tomorrowPeriodCount", { count: takingPlace(lessons).length })}
          </Badge>
        </div>
        <ol className={cn("flex flex-col p-3", wall ? "gap-3 p-4" : "gap-2")}>
          {dayRows.map((row) => {
            const lesson = lessons.find((l) => l.period === row.num);
            if (!lesson) {
              return (
                <li
                  key={`free-${row.num}`}
                  className={cn(
                    "flex items-center gap-3 rounded-xl border border-dashed border-border/70 px-4 text-muted-foreground",
                    wall ? "min-h-16" : "min-h-11",
                    TYPE.meta,
                  )}
                >
                  <span className={timeCol}>{formatTime(row.start)}</span>
                  <span>{t("freePeriodAria")}</span>
                </li>
              );
            }
            const color = style.color(lesson.subject);
            const Icon = style.icon(lesson.subject);
            const cancelled = lesson.change === "cancelled";
            const isNow = kind === "today" && !cancelled && currentPeriod === lesson.period;
            const over = kind === "today" && !isNow && now > lesson.end;
            return (
              <li
                key={lesson.period}
                aria-current={isNow ? "time" : undefined}
                className={cn(
                  "relative flex items-center gap-3 rounded-xl border px-4 py-1.5",
                  // Over: quieter, by its words' tone and a flat tile. Faded as a whole it could not be read (2.4:1).
                  over ? "bg-transparent text-muted-foreground" : "bg-card elev-sm",
                  wall ? "min-h-20 gap-4" : "min-h-14",
                  isNow ? "border-transparent ring-2 ring-primary" : "border-border",
                  cancelled && "border-dashed bg-muted/30",
                )}
                style={{ borderLeft: `4px solid ${over ? personTint(color, 45) : color}` }}
              >
                <span
                  className={cn("flex flex-col text-sm leading-tight", timeCol)}
                  style={over ? undefined : { color: personText(color) }}
                >
                  <span className="font-semibold">{formatTime(lesson.start)}</span>
                  <span className="text-muted-foreground">{formatTime(lesson.end)}</span>
                </span>
                <Icon
                  className={cn("shrink-0", wall ? "size-8" : "size-5", over && "opacity-60")}
                  strokeWidth={1.75}
                  style={over ? undefined : { color: personText(color) }}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate", TYPE.rowTitle)}><LessonName lesson={lesson} /></span>
                  <LessonMark lesson={lesson} className="block text-sm" />
                  {lesson.room && !cancelled && (
                    <span className={cn("block", TYPE.meta)}>
                      {t("roomLabel", { room: lesson.room })}
                    </span>
                  )}
                </span>
                {isNow && (
                  <Badge className="shrink-0" style={{ backgroundColor: color, color: personOn(color) }}>
                    {t("nowBadge")}
                  </Badge>
                )}
              </li>
            );
          })}
        </ol>
      </Card>

      {/* What goes in the bag for that day */}
      <Card className={cn("overflow-hidden self-start", !wall && "lg:order-first")}>
        <div className="flex items-center justify-between gap-3 border-b border-border/50 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Backpack className={cn("shrink-0 text-primary", wall ? "size-7" : "size-5")} strokeWidth={1.75} aria-hidden="true" />
            <h2 className={TYPE.section} data-pack-for={date}>
              {packHeading}
            </h2>
          </div>
          {items.length > 0 && (
            <span className={cn("shrink-0", TYPE.count)}>
              {t("packProgress", { packed: packedCount, total: items.length })}
            </span>
          )}
        </div>
        {items.length === 0 ? (
          <p className={cn("px-4 py-4", TYPE.meta)}>{t("packNothing")}</p>
        ) : (
          <div className={cn("flex flex-col p-3", wall ? "gap-3 p-4" : "gap-2")}>
            {items.map(({ subject, item, key }) => {
              const color = style.color(subject);
              return (
                <ChecklistItem
                  key={key}
                  checked={packed.has(key)}
                  onCheckedChange={() => onTogglePacked(key)}
                  color={color}
                  label={item}
                  // The bag's items are rows: TYPE.rowTitle on the shared checklist's label.
                  className={cn("[&_label]:text-base [&_label]:font-medium", wall && "min-h-[4.5rem] gap-4 [&_button[role=checkbox]]:size-8")}
                  meta={
                    <span className={TYPE.chip} style={{ color: personText(color) }}>
                      {subject}
                    </span>
                  }
                />
              );
            })}
          </div>
        )}
      </Card>
    </section>
  );
}

export interface WeekViewProps {
  /** Monday to Friday. */
  days: { name: string; date: string; dateLabel: string; status: SchoolDayStatus | undefined; lessons: DayLesson[] }[];
  rows: PeriodRow[];
  /** Today's column, 0 = Monday, or -1. */
  todayIndex: number;
  currentPeriod: number | null;
  style: SubjectStyle;
  formatTime: (hhmm: string) => string;
  /** A tap on a lesson of a school day. */
  onLesson: (date: string, lesson: DayLesson) => void;
}

/** The week: a grid of equal columns from `md`, a card per day below it. */
export function WeekView({ days, rows, todayIndex, currentPeriod, style, formatTime, onLesson }: WeekViewProps) {
  const t = useTranslations("schedule");
  const offOf = (d: WeekViewProps["days"][number]) => (d.status?.reason === "holiday" ? d.status : null);
  const timeCol = timeColumn(formatTime, "w-12");

  return (
    <>
      {/* Phone: a card per day, with rooms and the real free periods */}
      <div className="flex flex-col gap-4 md:hidden">
        {days.map((day, dayIndex) => {
          if (day.lessons.length === 0) return null;
          const isToday = dayIndex === todayIndex;
          const off = offOf(day);
          return (
            <Card
              key={day.date}
              className={cn("overflow-hidden", isToday && "ring-2 ring-primary/50")}
              data-week-day={day.date}
              data-week-day-off={off ? "true" : undefined}
              aria-current={isToday ? "date" : undefined}
            >
              <div className={cn("flex items-center justify-between gap-2 border-b border-border/50 px-4 py-2.5", isToday && "bg-primary/10")}>
                <span className={cn(TYPE.section, isToday && "text-primary")}>
                  {day.name} <span className={cn("font-sans font-normal tabular-nums", TYPE.meta)}>{day.dateLabel}</span>
                </span>
                {isToday && <Badge variant="secondary">{t("todayBadge")}</Badge>}
                {off && (
                  <Badge variant="secondary" className="min-w-0 max-w-[65%] gap-1">
                    <PartyPopper className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    <span className="truncate">{off.holiday || t("noSchool")}</span>
                  </Badge>
                )}
              </div>
              <ul className={cn("divide-y divide-border/30", off && "opacity-50")}>
                {rows.map((row) => {
                  const kind = cellKind(day.lessons, row);
                  if (kind === "none") return null;
                  const lesson = day.lessons.find((l) => l.period === row.num);
                  if (kind === "free" || !lesson) {
                    return (
                      <li key={row.num} className={cn("flex items-center gap-3 px-4 py-2.5", TYPE.meta)}>
                        <span className={timeCol}>{formatTime(row.start)}</span>
                        <span className="flex-1 rounded-lg border border-dashed border-border/70 px-2.5 py-1.5">{t("freePeriodAria")}</span>
                      </li>
                    );
                  }
                  const color = style.color(lesson.subject);
                  const Icon = style.icon(lesson.subject);
                  const cancelled = lesson.change === "cancelled";
                  const isNow = isToday && !cancelled && currentPeriod === lesson.period;
                  return (
                    <li
                      key={row.num}
                      aria-current={isNow ? "time" : undefined}
                      className={cn("flex items-center gap-3 px-4 py-2.5", isNow && "bg-primary/10")}
                    >
                      <span className={cn(timeCol, TYPE.meta)}>{formatTime(lesson.start)}</span>
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        disabled={!!off}
                        onClick={() => onLesson(day.date, lesson)}
                        data-lesson={`${day.date}|${lesson.period}`}
                        data-entry={`${day.date}|${lesson.period}`}
                        className={cn("flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg p-2.5 text-left", LESSON_FOCUS)}
                        style={{ backgroundColor: `${color}15`, borderLeft: `3px solid ${color}` }}
                      >
                        <Icon className="size-4 shrink-0" strokeWidth={1.75} style={{ color: personText(color) }} aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className={cn("block truncate", TYPE.rowTitle)} style={{ color: personText(color) }}><LessonName lesson={lesson} /></span>
                          <LessonMark lesson={lesson} className="block text-sm" />
                          {lesson.room && !cancelled && <span className={cn("block", TYPE.meta)}>{t("roomLabel", { room: lesson.room })}</span>}
                        </span>
                        {isNow && (
                          <Badge className="py-0" style={{ backgroundColor: color, color: personOn(color) }}>{t("nowBadge")}</Badge>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>
          );
        })}
      </div>

      {/* From md: the week as a grid of five equal columns */}
      <Card className="hidden overflow-hidden md:block">
        <table className="w-full table-fixed border-collapse">
          <thead>
            <tr>
              <th
                scope="col"
                className={cn(
                  "border-b border-border/50 p-3 text-left text-muted-foreground",
                  // the period gutter fits "10:45 vorm." in 12-hour time on one line
                  formatTime("10:45").length > 5 ? "w-28" : "w-20",
                  TYPE.axis,
                )}
              >
                <Clock className="size-4" aria-hidden="true" />
              </th>
              {days.map((day, index) => {
                const off = offOf(day);
                const isToday = index === todayIndex;
                return (
                  <th
                    key={day.date}
                    scope="col"
                    data-week-day={day.date}
                    data-week-day-off={off ? "true" : undefined}
                    aria-current={isToday ? "date" : undefined}
                    className={cn(
                      "border-b border-border/50 p-3 text-center",
                      TYPE.axis,
                      isToday ? "bg-primary/5 text-primary" : "text-muted-foreground",
                    )}
                  >
                    <span className="block">{day.name}</span>
                    <span className="block text-3xs font-normal tabular-nums">{day.dateLabel}</span>
                    {off && (
                      <span className="mt-0.5 flex items-center justify-center gap-1 text-3xs font-normal">
                        <PartyPopper className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        <span className="truncate">{off.holiday || t("noSchool")}</span>
                      </span>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.num} className="border-b border-border/30 last:border-0">
                <th scope="row" className={cn("p-3 text-left align-top text-muted-foreground", TYPE.axis)}>
                  <span className="block font-medium tabular-nums">{row.num}.</span>
                  <span className="block whitespace-nowrap text-3xs tabular-nums">{formatTime(row.start)}</span>
                </th>
                {days.map((day, dayIndex) => {
                  const kind = cellKind(day.lessons, row);
                  const lesson = day.lessons.find((l) => l.period === row.num);
                  const isToday = dayIndex === todayIndex;
                  const cancelled = lesson?.change === "cancelled";
                  const isNow = isToday && !!lesson && !cancelled && currentPeriod === lesson.period;
                  const off = offOf(day);
                  return (
                    <td key={day.date} className={cn("p-1.5 align-top", isToday && "bg-primary/5", off && "opacity-50")}>
                      {lesson ? (
                        <button
                          type="button"
                          aria-haspopup="dialog"
                          disabled={!!off}
                          onClick={() => onLesson(day.date, lesson)}
                          data-lesson={`${day.date}|${lesson.period}`}
                          data-entry={`${day.date}|${lesson.period}`}
                          aria-current={isNow ? "time" : undefined}
                          className={cn(
                            "relative block min-h-[3.25rem] w-full rounded-lg p-2.5 text-left",
                            LESSON_FOCUS,
                            isNow && "ring-2 ring-primary ring-offset-2 ring-offset-background",
                          )}
                          style={{
                            backgroundColor: `${style.color(lesson.subject)}15`,
                            borderLeft: `3px solid ${style.color(lesson.subject)}`,
                          }}
                        >
                          <span className="flex items-center gap-1.5">
                            {(() => {
                              const Icon = style.icon(lesson.subject);
                              return (
                                <Icon className="size-3.5 shrink-0" strokeWidth={1.75} style={{ color: personText(style.color(lesson.subject)) }} aria-hidden="true" />
                              );
                            })()}
                            <span className="truncate text-sm font-medium" style={{ color: personText(style.color(lesson.subject)) }}>
                              <LessonName lesson={lesson} />
                            </span>
                          </span>
                          <LessonMark lesson={lesson} className="block text-3xs [overflow-wrap:anywhere]" />
                          {lesson.room && !cancelled && <span className="block truncate text-3xs text-muted-foreground">{t("roomLabel", { room: lesson.room })}</span>}
                          {/* On the tile's corner, not under the name: the row keeps its height when a lesson starts. */}
                          {isNow && (
                            <Badge
                              className="absolute -top-2 right-1.5 px-1.5 py-0 text-3xs"
                              style={{ backgroundColor: style.color(lesson.subject), color: personOn(style.color(lesson.subject)) }}
                            >
                              {t("nowBadge")}
                            </Badge>
                          )}
                        </button>
                      ) : kind === "free" ? (
                        <div className="flex min-h-[3.25rem] items-center justify-center rounded-lg border border-dashed border-border/60 text-3xs text-muted-foreground">
                          {t("freePeriodAria")}
                        </div>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
