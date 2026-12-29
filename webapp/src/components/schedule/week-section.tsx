"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { TYPE } from "@/components/type-scale";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LessonDayDialog, type LessonDayTarget } from "@/components/schedule/lesson-day-dialog";
import { WeekView } from "@/components/schedule/timetable-views";
import type { SubjectStyle } from "@/hooks/use-subject-style";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import type { SignalSchoolBreak } from "@/lib/attention/types";
import { formatDay } from "@/lib/format-day";
import { keyToDate } from "@/lib/holiday-entries";
import { addDays } from "@/lib/local-date";
import { schoolDayStatusOn } from "@/lib/school-day-rule";
import { periodRows, type PeriodConfig } from "@/lib/timetable";
import { dayLessons, schoolWeekOf, type DayLesson, type TimetableChild, type TimetableRows } from "@/lib/timetable-day";

/** How many weeks ahead can be opened. The page's holidays reach further (NEXT_SCHOOL_DAY_HORIZON). */
const WEEKS_AHEAD = 12;

/**
 * The week under the day, and the weeks after it: for a cancellation the
 * school announced for next week, and to see the other one of A and B weeks.
 * A tap on a lesson opens it for that day.
 */
export function WeekSection({
  child,
  rows,
  breaks,
  bells,
  dayNames,
  firstMonday,
  startsNow,
  todayIndex,
  currentPeriod,
  style,
  formatTime,
  className,
}: {
  child: TimetableChild & { name: string };
  rows: TimetableRows;
  breaks: SignalSchoolBreak[];
  bells: PeriodConfig[];
  /** Monday to Friday. */
  dayNames: string[];
  /** The Monday the page starts at: this week's, or at the weekend the coming one. */
  firstMonday: string;
  /** Whether that is the week today is in. */
  startsNow: boolean;
  todayIndex: number;
  currentPeriod: number | null;
  style: SubjectStyle;
  formatTime: (hhmm: string) => string;
  className?: string;
}) {
  const t = useTranslations("schedule");
  const intlLocale = useIntlLocale();
  const [ahead, setAhead] = useState(0);
  // The last thing tapped stays while the dialog closes, so that it does not empty on the way out.
  const [target, setTarget] = useState<LessonDayTarget | null>(null);
  const [open, setOpen] = useState(false);
  const show = (next: LessonDayTarget) => {
    setTarget(next);
    setOpen(true);
  };
  const monday = addDays(firstMonday, 7 * ahead);
  const week = schoolWeekOf(child, monday);

  const days = dayNames.map((name, i) => {
    const date = addDays(monday, i);
    return {
      name,
      date,
      dateLabel: formatDay(keyToDate(date), intlLocale, "dayMonth"),
      status: schoolDayStatusOn(date, breaks),
      lessons: dayLessons(child, date, rows),
    };
  });
  const title =
    ahead === 0 && startsNow
      ? t("weekThis")
      : ahead === (startsNow ? 1 : 0)
        ? t("weekNext")
        : t("weekFrom", { date: formatDay(keyToDate(monday), intlLocale, "dayMonth") });

  const openLesson = (date: string, lesson: DayLesson) =>
    show({
      kind: "lesson",
      date,
      dateLabel: formatDay(keyToDate(date), intlLocale, "longWeekdayDayMonth"),
      lesson,
      regular: dayLessons(child, date, { schedules: rows.schedules, changes: [] }).find((l) => l.period === lesson.period) ?? null,
      week,
    });
  // An extra lesson goes on a school day, at a bell time nothing is on yet.
  const withRoom = days
    .filter((d) => d.status.school_day)
    .map((d) => ({
      date: d.date,
      label: `${d.name}, ${d.dateLabel}`,
      free: bells.filter((b) => !d.lessons.some((l) => l.period === b.num)),
    }))
    .filter((d) => d.free.length > 0);

  return (
    <section aria-labelledby="week-title" className={className} data-week={monday}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id="week-title" className={TYPE.section} aria-live="polite">
          {title}
        </h2>
        {week && (
          <Badge variant="outline" data-school-week={week}>
            {t("abWeek", { week })}
          </Badge>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="icon" className="size-11" onClick={() => setAhead(ahead - 1)} disabled={ahead === 0} aria-label={t("weekBack")}>
            <ChevronLeft className="size-5" aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon" className="size-11" onClick={() => setAhead(ahead + 1)} disabled={ahead === WEEKS_AHEAD} aria-label={t("weekForward")}>
            <ChevronRight className="size-5" aria-hidden="true" />
          </Button>
          <Button variant="outline" className="h-11 gap-2" onClick={() => show({ kind: "extra", days: withRoom })} disabled={withRoom.length === 0}>
            <Plus className="size-4" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">{t("extraLesson")}</span>
          </Button>
        </div>
      </div>
      <p className={TYPE.meta}>{t("weekTapHint")}</p>
      <WeekView
        days={days}
        rows={periodRows(days.map((d) => d.lessons), bells)}
        todayIndex={ahead === 0 ? todayIndex : -1}
        currentPeriod={currentPeriod}
        style={style}
        formatTime={formatTime}
        onLesson={openLesson}
      />
      {target && (
        <LessonDayDialog open={open} target={target} child={child} style={style} formatTime={formatTime} onClose={() => setOpen(false)} />
      )}
    </section>
  );
}
