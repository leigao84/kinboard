"use client";

import { useState, useEffect, useMemo } from "react";
import { useFamilyDisplayZone } from "@/hooks/use-family-time";
import { toFamilyWall } from "@/lib/family-wall-time";
import { motion } from "framer-motion";
import {
  GraduationCap,
  Clock,
  BookOpen,
  PartyPopper,
  ChevronRight,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { WidgetStatus, WidgetCard, widgetHeaderLink, WidgetLoadFailed } from "@/components/widget-card";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import Link from "@/components/intent-link";
import { personText, personTint } from "@/lib/person-color";
import { useTranslations } from "next-intl";
import { useSchedules, usePeople } from "@/hooks";
import { useSchoolBreaks } from "@/hooks/use-school-days";
import { addDays, toLocalDateKey } from "@/lib/local-date";
import { nextSchoolDay, NEXT_SCHOOL_DAY_HORIZON, schoolDayStatusOn } from "@/lib/school-day-rule";
import { keyToDate } from "@/lib/holiday-entries";
import { useSetting } from "@/hooks";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { DEFAULT_SCHEDULE_WIDGET_SETTINGS, type ScheduleWidgetSettings } from "@/types/widgets";
import { useTimeFormat } from "@/hooks/use-time-format";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formatDay } from "@/lib/format-day";
import { useEntrance } from "@/hooks/use-entrance";
import { useSubjectStyle } from "@/hooks/use-subject-style";
import { useScheduleChanges } from "@/hooks/use-schedule-changes";
import { dayLessons, takingPlace, type DayLesson } from "@/lib/timetable-day";
import { CancelledLine, LessonMark, LessonName } from "@/components/schedule/lesson-mark";

/** A lesson of the day shown, with what is different about it that day. */
export type TimeSlot = DayLesson;

interface ScheduleWidgetProps {
  personId?: string;
  className?: string;
}

// `now` in each of these is the family's wall time (lib/family-wall-time.ts,
// #700): lessons are "HH:MM" on the family's clock.
function getCurrentPeriod(schedule: TimeSlot[], now: Date): number | null {
  const currentTime = `${now.getHours().toString().padStart(2, "0")}:${now.getMinutes().toString().padStart(2, "0")}`;

  for (const slot of schedule) {
    if (currentTime >= slot.start && currentTime <= slot.end) {
      return slot.period;
    }
  }
  return null;
}

export function getPeriodProgress(slot: TimeSlot, now: Date): number {
  const [startH, startM] = slot.start.split(":").map(Number);
  const [endH, endM] = slot.end.split(":").map(Number);
  const startMinutes = startH * 60 + startM;
  const endMinutes = endH * 60 + endM;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const total = endMinutes - startMinutes;
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, ((nowMinutes - startMinutes) / total) * 100));
}

export function getRemainingMinutes(slot: TimeSlot, now: Date): number {
  const [endH, endM] = slot.end.split(":").map(Number);
  const endMinutes = endH * 60 + endM;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return Math.max(0, endMinutes - nowMinutes);
}

function getNextPeriod(schedule: TimeSlot[], now: Date): TimeSlot | null {
  const currentTime = `${now.getHours().toString().padStart(2, "0")}:${now.getMinutes().toString().padStart(2, "0")}`;

  const upcoming = schedule
    .filter((slot) => slot.start > currentTime)
    .sort((a, b) => a.start.localeCompare(b.start));

  return upcoming[0] || null;
}

function ScheduleWidgetSkeleton() {
  const t = useTranslations("scheduleWidget");
  return (
    <Card aria-label={t("loadingAria")} aria-busy="true">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Skeleton className="size-5 rounded" />
            <Skeleton className="h-5 w-24" />
          </div>
          <Skeleton className="h-5 w-16 rounded-full" />
        </div>
      </CardHeader>
      <CardContent>
        <Skeleton className="h-24 w-full rounded-xl" />
        <div className="flex gap-2 mt-4">
          <Skeleton className="h-5 w-16 rounded-full" />
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
      </CardContent>
    </Card>
  );
}

/** What the schedule reads in common with Home: the family's people, from HomeDataProvider in a designed Home (RFC-022). */
export interface ScheduleSource {
  people: ReturnType<typeof usePeople>["data"];
  isLoading: boolean;
  isError?: boolean;
}

/**
 * One child's school day as the schedule card shows it: whose it is, the
 * lessons of today (or, in the evening, of the next school day), the one
 * running now and the next, or why there is no school. The card and the
 * schedule in a designed Home's box (components/layouts/home-widgets/
 * schedule.tsx) both draw from this. Without `propPersonId` it is the
 * selected child's, else the first child's; `shared` hands over Home's
 * people instead of asking for them.
 */
export function useScheduleDay(propPersonId: string | undefined, shared?: ScheduleSource) {
  const t = useTranslations("scheduleWidget");
  const intlLocale = useIntlLocale();
  // The family's clock (#700): which day it is, whether the evening preview
  // is on, and which lesson is running. Ticks every minute as an instant.
  const zone = useFamilyDisplayZone();
  const [tick, setTick] = useState(() => Date.now());
  const currentTime = useMemo(() => toFamilyWall(tick, zone), [tick, zone]);
  const [selectedChildId, setSelectedChildId] = useState<string | null>(null);
  const ownPeople = usePeople({ enabled: !shared });
  const people = shared ? shared.people : ownPeople.data;
  const loadingPeople = shared ? shared.isLoading : ownPeople.isLoading;
  const peopleFailed = shared ? !!shared.isError : ownPeople.isError;

  // Get all children for the selector
  const children = people?.filter((p) => p.is_child) || [];

  // If no personId provided, auto-select first child or use selected child
  const firstChild = children[0];
  const personId = propPersonId || selectedChildId || firstChild?.id;

  const { data: schedules, isLoading: loadingSchedules, isError: schedulesFailed } = useSchedules(personId);
  const { data: widgetSettings } = useSetting<ScheduleWidgetSettings>(SETTINGS_KEYS.scheduleWidget, DEFAULT_SCHEDULE_WIDGET_SETTINGS);
  // The family's subjects, as the timetable page colours them: one colour
  // and icon per subject on every screen (lib/subject-style.ts).
  const subjectStyle = useSubjectStyle();

  // Which days have no school: the server's rule (lib/school-day-rule.ts),
  // fed the family's holidays, from today to as far as the next-school-day
  // preview looks. The family's date, as the rest of the widget uses.
  const todayKey = toLocalDateKey(currentTime);
  const { breaks, isLoading: loadingBreaks } = useSchoolBreaks(
    todayKey,
    addDays(todayKey, NEXT_SCHOOL_DAY_HORIZON),
  );

  const { data: changes, isLoading: loadingChanges, isError: changesFailed } = useScheduleChanges(todayKey);

  // Update every minute
  useEffect(() => {
    const interval = setInterval(() => setTick(Date.now()), 60000);
    return () => clearInterval(interval);
  }, []);

  // Waiting for the holidays too: lessons first and a day off a moment later
  // would flash a timetable nobody has today (the card shows its skeleton).
  const loading = loadingSchedules || loadingPeople || loadingBreaks || loadingChanges;
  // Failed, with nothing loaded: without the people the card would say no
  // child is set up, without the timetable that there are no lessons today,
  // and without the day's changes that a cancelled lesson takes place.
  const failed = (peopleFailed && !people) || (schedulesFailed && !schedules) || (changesFailed && !changes);

  const nowTime = `${currentTime.getHours().toString().padStart(2, "0")}:${currentTime.getMinutes().toString().padStart(2, "0")}`;
  const tomorrowFrom = widgetSettings?.tomorrowFrom ?? DEFAULT_SCHEDULE_WIDGET_SETTINGS.tomorrowFrom!;
  const previewNextDay = tomorrowFrom !== "off" && nowTime >= tomorrowFrom;

  // Today, by the same rule as the server's "school tomorrow": a weekend, a
  // school break, a holiday-calendar event or a public holiday is no school.
  const today = schoolDayStatusOn(todayKey, breaks);

  // The child's lessons on a date: the right week, and the day's changes.
  const person = people?.find((p) => p.id === personId);
  const lessonsOn = (date: string) => (person ? dayLessons(person, date, { schedules, changes }) : []);

  // In the evening, the next day there is school and this child has lessons:
  // past the weekend, and past every holiday and break, not just Saturday and Sunday.
  const hasLessons = (_dow: number, date: string) => takingPlace(lessonsOn(date)).length > 0;
  const next = previewNextDay && schedules?.length ? nextSchoolDay(todayKey, breaks, { hasLessons }) : null;
  const nextLabel = !next
    ? null
    : next.date === addDays(todayKey, 1)
      ? t("nextSchoolDay")
      : t("nextSchoolDayOn", {
          date: formatDay(keyToDate(next.date), intlLocale, "weekdayDayMonthCompact"),
        });

  // The day shown, cancelled lessons included; what is on now, what comes
  // next and when school is over go by the lessons that take place.
  const todaySchedule: TimeSlot[] = next ? lessonsOn(next.date) : today.school_day ? lessonsOn(todayKey) : [];
  const attended = takingPlace(todaySchedule);

  const personName = person?.name || t("title");
  const personColor = person?.color || "#a855f7";

  const currentPeriod = getCurrentPeriod(attended, currentTime);
  const nextPeriod = getNextPeriod(attended, currentTime);
  const currentSlot = attended.find((s) => s.period === currentPeriod);

  // Check if school day is over
  const lastSlot = attended[attended.length - 1];
  const timeNow = `${currentTime.getHours().toString().padStart(2, "0")}:${currentTime.getMinutes().toString().padStart(2, "0")}`;
  const schoolOver = lastSlot && timeNow > lastSlot.end;

  // A day off, unless the evening preview has moved on to the next school day.
  const dayOff = next ? null : today.school_day ? null : today;
  const isWeekend = dayOff?.reason === "weekend";
  const noScheduleToday = todaySchedule.length === 0;

  return {
    /** Now on the family's clock, for the lesson's progress and minutes left. */
    now: currentTime,
    loading,
    failed,
    personId,
    children,
    setSelectedChildId,
    person,
    personName,
    personColor,
    equalSize: widgetSettings?.equalSize ?? false,
    next,
    nextLabel,
    todaySchedule,
    currentSlot,
    nextPeriod,
    schoolOver,
    dayOff,
    isWeekend,
    noScheduleToday,
    /** A lesson's colour, from the family's subjects; grey when it has none. */
    getSubjectColor: subjectStyle.color,
    /** A lesson's icon, from the family's subjects; the cap when it has none. */
    getSubjectIcon: subjectStyle.icon,
  };
}

export function ScheduleWidget({
  personId: propPersonId,
  className = "",
}: ScheduleWidgetProps) {
  // Period times are stored as "HH:MM" and were printed raw, so they stayed
  // 24-hour whatever Settings → Design said (issue #244). Same renderer the
  // weather widget uses for sunrise and sunset.
  const { formatWallClock } = useTimeFormat();
  const entrance = useEntrance({ scale: 0.98, delay: 0.06, duration: 0.24 });
  const t = useTranslations("scheduleWidget");
  const {
    now,
    loading,
    failed,
    personId,
    children,
    setSelectedChildId,
    person,
    personName,
    personColor,
    equalSize,
    next,
    nextLabel,
    todaySchedule,
    currentSlot,
    nextPeriod,
    schoolOver,
    dayOff,
    isWeekend,
    noScheduleToday,
    getSubjectColor,
    getSubjectIcon,
  } = useScheduleDay(propPersonId);

  if (loading) {
    return <ScheduleWidgetSkeleton />;
  }

  if (failed) {
    return <WidgetLoadFailed icon={GraduationCap} title={t("title")} message={t("errorMessage")} className={className} />;
  }

  // No child configured
  if (!personId) {
    return (
      // Deliberately NOT h-full. An unconfigured widget was taking a full grid
      // cell in prime position on the wall, and because a taller neighbour set
      // the row height it also left a ~500x230px hole beside it (audit KB-06).
      // A compact card states the same thing and lets the grid pack around it.
      <Card className={`accent-border-top ${className}`}>
        <CardContent className="flex items-center gap-3 p-4">
          <span className="icon-badge shrink-0">
            <GraduationCap className="size-5" strokeWidth={1.75} />
          </span>
          <div className="min-w-0">
            <p className="font-display text-base font-semibold leading-tight">{t("title")}</p>
            <p className="text-xs text-muted-foreground">{t("noChildTitle")}</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <TooltipProvider>
    <motion.div
      {...entrance}
    >
      <WidgetCard
        icon={GraduationCap}
        title={t("title")}
        className={`h-full ${className}`}
        headerRight={
          <Tooltip>
            <TooltipTrigger asChild>
              <Link
                href="/schedule"
                className={widgetHeaderLink}
                aria-label={t("viewAllAria")}
              >
                <ChevronRight className="size-4 text-muted-foreground" />
              </Link>
            </TooltipTrigger>
            <TooltipContent>
              <p>{t("viewAllTooltip")}</p>
            </TooltipContent>
          </Tooltip>
        }
      >
        {/* Only an unpinned card gets the child switcher. `personId` below
            resolves as `propPersonId || selectedChildId || firstChild?.id`,
            so on a card the dashboard pinned to one child (the per-child
            option from discussion #264) the prop always wins and these
            buttons would set state nothing reads — controls on the wall
            that visibly do nothing. Pinned cards show the name badge. */}
        {!propPersonId && children.length > 1 ? (
          <div className="flex flex-wrap gap-2">
            {children.map((child) => (
              <button
                key={child.id}
                onClick={() => setSelectedChildId(child.id)}
                className={`min-h-11 min-w-11 max-w-full [overflow-wrap:anywhere] text-sm px-3 py-1 rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-1 focus-visible:ring-offset-background ${
                  child.id === personId
                    ? "font-semibold shadow-[inset_0_0_0_1px_currentColor]"
                    : "hover:bg-accent/50"
                }`}
                style={{
                  // Raw colour as text on a tint of itself measured
                  // 2.1-3.4:1 in dark mode; personText/personTint flip
                  // with the theme. The border is non-text (3:1) so it
                  // keeps the identity colour unmodified.
                  borderColor: child.color || personColor,
                  color: personText(child.color || personColor),
                  backgroundColor:
                    child.id === personId
                      ? personTint(child.color || personColor)
                      : undefined,
                }}
                aria-label={t("childSelectAria", { name: child.name })}
                aria-pressed={child.id === personId}
              >
                {child.name}
              </button>
            ))}
          </div>
        ) : person ? (
          <Badge
            variant="outline"
            className="w-fit max-w-full whitespace-normal [overflow-wrap:anywhere]"
            style={{ borderColor: personColor, color: personText(personColor) }}
          >
            {personName}
          </Badge>
        ) : null}
        <div>
          {nextLabel && !noScheduleToday && (
            <p className="mb-3 text-sm font-medium text-primary" data-next-school-day={next?.date}>{nextLabel}</p>
          )}
          {dayOff?.reason === "holiday" ? (
            /* A holiday or a school break: named, never the weekday's lessons */
            <div className="text-center py-4" data-day-off={dayOff.date}>
              <PartyPopper className="size-8 mx-auto mb-2 text-primary/60" strokeWidth={1.75} />
              <p className="font-medium break-words line-clamp-2">{dayOff.holiday || t("noSchoolToday")}</p>
              {dayOff.holiday ? <p className="text-sm text-muted-foreground">{t("noSchoolToday")}</p> : null}
            </div>
          ) : isWeekend ? (
            /* Weekend */
            <WidgetStatus icon={PartyPopper} message={t("weekend")} />
          ) : noScheduleToday ? (
            /* No schedule configured */
            <div className="text-center py-4">
              <GraduationCap className="size-8 mx-auto mb-2 text-primary/20" />
              <p className="text-muted-foreground text-sm">{t("noScheduleToday")}</p>
            </div>
          ) : equalSize || next ? (
            <div className="space-y-2">
              {todaySchedule.map((slot) => {
                const SubjectIcon = getSubjectIcon(slot.subject);
                return (
                  <div key={slot.period} className="flex items-center gap-3 rounded-lg bg-muted/30 px-3 py-2">
                    <SubjectIcon className="size-5 shrink-0" style={{ color: getSubjectColor(slot.subject) }} />
                    <span className="min-w-0 flex-1 truncate font-medium">
                      <LessonName lesson={slot} /> <LessonMark lesson={slot} className="text-xs" />
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{formatWallClock(slot.start)}–{formatWallClock(slot.end)}</span>
                  </div>
                );
              })}
            </div>
          ) : schoolOver ? (
            /* School day over */
            <WidgetStatus icon={PartyPopper} message={t("schoolOver")} />
          ) : currentSlot ? (
            /* Currently in class */
            <div className="flex flex-col gap-4" aria-live="polite" aria-atomic="true">
              {/* Current class */}
              <div
                className="p-4 rounded-xl"
                style={{
                  backgroundColor: `${getSubjectColor(currentSlot.subject)}15`,
                  borderLeft: `4px solid ${getSubjectColor(currentSlot.subject)}`,
                }}
              >
                <div className="flex items-center gap-2 mb-1">
                  <Badge style={{ backgroundColor: getSubjectColor(currentSlot.subject) }}>
                    {t("nowBadge")}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {t("periodNumber", { period: currentSlot.period })}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {(() => {
                    const SubjectIcon = getSubjectIcon(currentSlot.subject);
                    return <SubjectIcon className="size-5" style={{ color: getSubjectColor(currentSlot.subject) }} />;
                  })()}
                  <p className="text-xl font-medium">{currentSlot.subject}</p>
                </div>
                <LessonMark lesson={currentSlot} className="text-sm" />
                <div className="flex items-center gap-3 mt-1 text-sm text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <Clock className="size-3" />
                    {formatWallClock(currentSlot.start)} - {formatWallClock(currentSlot.end)}
                  </span>
                  {currentSlot.room && <span>{t("roomLabel", { room: currentSlot.room })}</span>}
                  <span className="ml-auto tabular-nums">
                    {t("remainingMinutes", { minutes: getRemainingMinutes(currentSlot, now) })}
                  </span>
                </div>
                {/* Period progress bar */}
                <div className="mt-2.5 h-1 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                  <motion.div
                    className="h-full rounded-full"
                    style={{ backgroundColor: getSubjectColor(currentSlot.subject) }}
                    initial={{ width: 0 }}
                    animate={{ width: `${getPeriodProgress(currentSlot, now)}%` }}
                    transition={{ duration: 0.8, ease: "easeOut" }}
                  />
                </div>
              </div>

              {/* Next class */}
              {nextPeriod && (
                <div className="flex items-center gap-3 text-sm">
                  <span className="text-muted-foreground">{t("afterCurrent")}</span>
                  <div className="flex items-center gap-2">
                    {(() => {
                      const NextIcon = getSubjectIcon(nextPeriod.subject);
                      return <NextIcon className="size-4" style={{ color: getSubjectColor(nextPeriod.subject) }} />;
                    })()}
                    <span className="font-medium">{nextPeriod.subject}</span>
                    <span className="text-muted-foreground">{t("atTime", { time: formatWallClock(nextPeriod.start) })}</span>
                  </div>
                </div>
              )}
              <CancelledLine lessons={todaySchedule} className="text-sm" />
            </div>
          ) : nextPeriod ? (
            /* Before school or between classes */
            <div className="flex flex-col gap-4">
              <p className="text-sm text-muted-foreground">{t("nextPeriodHeading")}</p>
              <div
                className="p-4 rounded-xl"
                style={{
                  backgroundColor: `${getSubjectColor(nextPeriod.subject)}15`,
                  borderLeft: `4px solid ${getSubjectColor(nextPeriod.subject)}`,
                }}
              >
                <div className="flex items-center gap-2">
                  {(() => {
                    const NextSubjectIcon = getSubjectIcon(nextPeriod.subject);
                    return <NextSubjectIcon className="size-5" style={{ color: getSubjectColor(nextPeriod.subject) }} />;
                  })()}
                  <p className="text-xl font-medium">{nextPeriod.subject}</p>
                </div>
                <LessonMark lesson={nextPeriod} className="text-sm" />
                <div className="flex items-center gap-3 mt-1 text-sm text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <Clock className="size-3" />
                    {formatWallClock(nextPeriod.start)}
                  </span>
                  {nextPeriod.room && <span>{t("roomLabel", { room: nextPeriod.room })}</span>}
                </div>
              </div>

              {/* Remaining classes */}
              <div className="flex flex-wrap gap-1">
                {todaySchedule
                  .filter((s) => s.start > nextPeriod.start)
                  .slice(0, 4)
                  .map((slot) => (
                    <Badge
                      key={slot.period}
                      variant="outline"
                      className="text-xs"
                      style={{
                        borderColor: getSubjectColor(slot.subject),
                        color: getSubjectColor(slot.subject),
                      }}
                    >
                      <LessonName lesson={slot} />
                    </Badge>
                  ))}
              </div>
              <CancelledLine lessons={todaySchedule} className="text-sm" />
            </div>
          ) : (
            /* No schedule today, or every lesson of it cancelled */
            <>
              <WidgetStatus icon={BookOpen} message={t("noLessonsToday")} />
              <CancelledLine lessons={todaySchedule} className="text-center text-sm" />
            </>
          )}
        </div>
      </WidgetCard>
    </motion.div>
    </TooltipProvider>
  );
}

export { ScheduleWidgetSkeleton };
