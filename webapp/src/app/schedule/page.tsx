"use client";

import { TYPE } from "@/components/type-scale";
import { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import { useFamilyDisplayZone } from "@/hooks/use-family-time";
import { toFamilyWall } from "@/lib/family-wall-time";
import { motion } from "framer-motion";
import { GraduationCap, PartyPopper, Pencil } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Skeleton } from "@/components/ui/skeleton";
import { PersonAvatar } from "@/components/person-avatar";
import { ErrorState } from "@/components/error-state";
import { personText } from "@/lib/person-color";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { FocusDay } from "@/components/schedule/timetable-views";
import { WeekSection } from "@/components/schedule/week-section";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useSchedules, usePeople, useSetting, useKeyboardShortcuts, useSwipeNavigation } from "@/hooks";
import { useSubjectStyle } from "@/hooks/use-subject-style";
import { useMediaQuery } from "@/hooks/use-fit-to-width";
import { DEFAULT_PACK_ITEMS, PACK_ITEMS_SETTING_KEY, type PackItemConfig } from "@/lib/schedule-pack-items";
import {
  DEFAULT_PERIODS,
  PERIODS_SETTING_KEY,
  childPeriods,
  clockOf,
  focusDay,
  packListFor,
  periodRows,
  type PeriodConfig,
} from "@/lib/timetable";
import type { Lesson } from "@/lib/lesson";
import { dayLessons, takingPlace } from "@/lib/timetable-day";
import { timetabledChildren } from "@/lib/timetabled-children";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { DEFAULT_SCHEDULE_WIDGET_SETTINGS, type ScheduleWidgetSettings } from "@/types/widgets";
import { useTimeFormat } from "@/hooks/use-time-format";
import { useSchoolBreaks } from "@/hooks/use-school-days";
import { useScheduleChanges } from "@/hooks/use-schedule-changes";
import { addDays, toLocalDateKey } from "@/lib/local-date";
import { dayOfWeekOf, nextSchoolDay, NEXT_SCHOOL_DAY_HORIZON, schoolDayStatusOn } from "@/lib/school-day-rule";
import { keyToDate } from "@/lib/holiday-entries";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formatDay } from "@/lib/format-day";

/** Nothing ticked yet. */
const NOTHING_PACKED: ReadonlySet<string> = new Set();

/**
 * The portrait kitchen panel (1080×1920) and its like: tall, and wide enough
 * for two columns. It gets the room screen's treatment, big tiles read from
 * across the kitchen; a laptop or a tablet in landscape does not.
 */
const WALL_QUERY = "(orientation: portrait) and (min-height: 1400px) and (min-width: 900px)";

export default function SchedulePage() {
  // Period times are stored as "HH:MM" and were printed raw, so they stayed
  // 24-hour whatever Settings → Design said (issue #244). Same renderer the
  // weather widget uses for sunrise and sunset.
  const { formatWallClock } = useTimeFormat();
  useKeyboardShortcuts();
  useSwipeNavigation();

  const t = useTranslations("schedule");
  // The day-off and next-school-day wording is the timetable widget's own.
  const tWidget = useTranslations("scheduleWidget");
  const intlLocale = useIntlLocale();
  const router = useRouter();
  const wall = useMediaQuery(WALL_QUERY);
  const DAYS = [
    t("days.monday"),
    t("days.tuesday"),
    t("days.wednesday"),
    t("days.thursday"),
    t("days.friday"),
  ];

  // The family's clock (#700): which day, which week, which lesson is now.
  const zone = useFamilyDisplayZone();
  const [tick, setTick] = useState(() => Date.now());
  const currentTime = useMemo(() => toFamilyWall(tick, zone), [tick, zone]);
  const people = usePeople();
  const style = useSubjectStyle();
  const { data: packItemsSetting } = useSetting<PackItemConfig[]>(PACK_ITEMS_SETTING_KEY, DEFAULT_PACK_ITEMS);
  const packItems = packItemsSetting || DEFAULT_PACK_ITEMS;
  const { data: familyPeriods } = useSetting<PeriodConfig[]>(PERIODS_SETTING_KEY, DEFAULT_PERIODS);
  // Home's "show the next school day from" time: once a family sets it, the
  // page turns over to the next school day at the same moment Home does.
  const { data: widgetSettings } = useSetting<ScheduleWidgetSettings>(
    SETTINGS_KEYS.scheduleWidget,
    DEFAULT_SCHEDULE_WIDGET_SETTINGS,
  );

  const children = useMemo(() => people.data?.filter((p) => p.is_child) || [], [people.data]);
  const [pickedChildId, setSelectedChildId] = useState<string | null>(null);
  // Arriving from Settings → Stundenplan ("Zum Stundenplan") with ?child=:
  // that child, not the first. Read after mounting, so the server render and
  // the first paint agree.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("child");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one read of the address on arrival
    if (wanted) setSelectedChildId(wanted);
  }, []);
  // The child picked here, else the first.
  const selectedChild = children.find((c) => c.id === pickedChildId) ?? children[0];
  const selectedChildId = selectedChild?.id ?? null;

  // Ticked bag items, per child and day, for as long as the page is open: a
  // shared wall screen that ticks Mira's bag, looks at Jonas' and comes back
  // still has Mira's ticks. Not saved (proposal, "deliberately left out").
  const [packed, setPacked] = useState<Map<string, ReadonlySet<string>>>(() => new Map());
  const schedules = useSchedules(selectedChildId || undefined);

  // Update time every minute
  useEffect(() => {
    const interval = setInterval(() => setTick(Date.now()), 60000);
    return () => clearInterval(interval);
  }, []);

  // Which days have no school: the same rule (lib/school-day-rule.ts), fed the
  // same rows, as the timetable widget and the server's "school tomorrow".
  // The week shown is this one on a weekday and the coming one at the
  // weekend, so the breaks start at its Monday and reach as far as the next
  // school day can be.
  const jsDay = currentTime.getDay();
  const todayKey = toLocalDateKey(currentTime);
  const now = clockOf(currentTime);
  const isWeekday = jsDay >= 1 && jsDay <= 5;
  const weekMonday = isWeekday ? addDays(todayKey, 1 - jsDay) : addDays(todayKey, jsDay === 6 ? 2 : 1);
  const { breaks, isLoading: loadingBreaks } = useSchoolBreaks(
    isWeekday ? weekMonday : todayKey,
    addDays(todayKey, NEXT_SCHOOL_DAY_HORIZON),
  );
  const today = schoolDayStatusOn(todayKey, breaks);
  // A holiday or a school break today, named; null on a school day or an ordinary weekend.
  const todayOff = today.reason === "holiday" ? today : null;

  // Today's column (0 = Monday … 4 = Friday), or -1: a weekend, or a day off,
  // whose lessons are not on today and must not be highlighted as current.
  const currentDayIndex = today.school_day ? jsDay - 1 : -1;

  // The child's bell times, and their lessons on a date: the right one of A
  // and B weeks, with what is different on just that day (lib/timetable-day.ts).
  const bells = useMemo(() => childPeriods(selectedChild, familyPeriods).periods, [selectedChild, familyPeriods]);
  const changes = useScheduleChanges(todayKey);
  const timetable = { schedules: schedules.data, changes: changes.data };
  const lessonsOn = (date: string) => (selectedChild ? dayLessons(selectedChild, date, timetable) : []);
  const hasTimetable = !!selectedChild && timetabledChildren([selectedChild], schedules.data).length > 0;

  // What takes place today: a cancelled first lesson is not when school starts.
  const todayAll = currentDayIndex >= 0 ? lessonsOn(todayKey) : [];
  const todayLessons = takingPlace(todayAll);
  const currentLesson = todayLessons.find((l) => now >= l.start && now <= l.end) ?? null;
  const currentPeriod = currentLesson?.period ?? null;

  // The next day there is school and this child has lessons, by the widget's
  // rule: past the weekend, and past every public holiday, school break and
  // holiday-calendar day.
  const hasLessons = (dow: number, date: string) => dow >= 1 && dow <= 5 && takingPlace(lessonsOn(date)).length > 0;
  const next = hasTimetable ? nextSchoolDay(todayKey, breaks, { hasLessons }) : null;

  // The day the page leads with: today until school is over (or until Home's
  // tomorrowFrom, once set), then the next school day.
  const focus = focusDay({
    now,
    todayIsSchoolDay: today.school_day,
    todayLessons,
    tomorrowFrom: widgetSettings?.tomorrowFrom,
  });
  const focusDate = focus === "today" ? todayKey : (next?.date ?? null);
  const focusLessons = focus === "today" ? todayAll : next ? lessonsOn(next.date) : [];
  const pack = packListFor(takingPlace(focusLessons), packItems);

  // How to name the next school day: "Montag" from Friday to Sunday, "Morgen,
  // Mittwoch" for tomorrow, and by its date when days off lie in between.
  const nextIsComingMonday =
    !!next && next.weekday === "monday" && (jsDay === 5 || !isWeekday) && next.date <= addDays(todayKey, 3);
  const nextKind: "tomorrow" | "monday" | "date" | null = !next
    ? null
    : nextIsComingMonday
      ? "monday"
      : next.date === addDays(todayKey, 1)
        ? "tomorrow"
        : "date";
  const nextDateLabel = next ? formatDay(keyToDate(next.date), intlLocale, "weekdayDayMonthCompact") : "";
  const nextDayName = next ? DAYS[dayOfWeekOf(next.date) - 1] ?? "" : "";

  const focusTitle =
    focus === "today"
      ? t("focusToday", { day: DAYS[jsDay - 1] })
      : nextKind === "monday"
        ? t("tomorrowMonday")
        : nextKind === "tomorrow"
          ? t("focusTomorrow", { day: nextDayName })
          : tWidget("nextSchoolDayOn", { date: nextDateLabel });
  const packHeading =
    focus === "today"
      ? t("packForToday")
      : nextKind === "monday"
        ? t("packForMonday")
        : nextKind === "tomorrow"
          ? t("packForTomorrow")
          : t("packForDate", { date: nextDateLabel });

  const packKey = `${selectedChildId}|${focusDate}`;
  const packedKeys = packed.get(packKey) ?? NOTHING_PACKED;
  const togglePacked = useCallback(
    (key: string) => {
      setPacked((prev) => {
        const next = new Map(prev);
        const keys = new Set(prev.get(packKey) ?? []);
        if (keys.has(key)) keys.delete(key);
        else keys.add(key);
        next.set(packKey, keys);
        return next;
      });
    },
    [packKey],
  );

  const editHref = selectedChildId ? `/settings/schedule?child=${selectedChildId}` : "/settings/schedule";

  const shell = (body: React.ReactNode, header: Partial<React.ComponentProps<typeof PageHeader>> = {}) => (
    <main id="main-content" className="min-h-page relative overflow-hidden">
      <div className="page-gradient" />
      <div className={`relative z-10 mx-auto max-w-7xl p-4 md:p-8 safe-area-inset ${wall ? "max-w-none" : ""}`}>
        <PageHeader icon={GraduationCap} title={t("title")} backHref="/" className="mb-6" {...header} />
        {body}
      </div>
    </main>
  );

  // Loading. Waiting for the holidays too: lessons highlighted first and a
  // day off a moment later would flash a timetable nobody has today.
  const child = selectedChild;
  if (people.isLoading || (selectedChildId && schedules.isLoading) || changes.isLoading || loadingBreaks) {
    return shell(<Skeleton className="h-96 w-full rounded-xl" />, { subtitle: <Skeleton className="h-4 w-24" /> });
  }

  // The family could not be read. Not "no children": that would send a
  // family whose children are all there off to set them up again.
  if (people.isError && !people.data) {
    return shell(
      <ErrorState title={t("peopleErrorTitle")} message={t("loadErrorMessage")} onRetry={() => void people.refetch()} />,
    );
  }

  // No children configured
  if (!child) {
    return shell(
      <EmptyState
        icon={GraduationCap}
        title={t("noChildrenTitle")}
        description={t("noChildrenDescription")}
        action={{ label: t("noChildrenAction"), onClick: () => router.push("/settings/people") }}
      />,
    );
  }

  const childPicker =
    children.length > 1 ? (
      <ToggleGroup
        type="single"
        variant="pill"
        value={selectedChildId || ""}
        onValueChange={(value) => {
          if (value) setSelectedChildId(value);
        }}
        className="household-switch flex-wrap justify-end gap-1 p-1"
        aria-label={t("childSelectorAria")}
      >
        {children.map((child) => (
          <ToggleGroupItem key={child.id} value={child.id} aria-label={child.name} className="min-h-11 gap-2 rounded-xl px-2 sm:px-3">
            <PersonAvatar name={child.name} color={child.color} avatarUrl={child.avatar_url} size={24} />
            <span className="max-w-28 truncate">{child.name}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    ) : selectedChild ? (
      <div className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5">
        <PersonAvatar name={selectedChild.name} color={selectedChild.color} avatarUrl={selectedChild.avatar_url} size={24} />
        <span className="text-sm font-medium">{selectedChild.name}</span>
      </div>
    ) : null;

  const actions = (
    <>
      {childPicker}
      <Button variant="outline" size="sm" className="h-11 gap-2" asChild>
        <Link href={editHref} aria-label={t("editAria", { name: selectedChild?.name ?? "" })}>
          <Pencil className="size-4" aria-hidden="true" />
          <span className="hidden sm:inline">{t("editButton")}</span>
        </Link>
      </Button>
    </>
  );
  const subtitle = todayOff
    ? todayOff.holiday || tWidget("noSchoolToday")
    : isWeekday
      ? DAYS[jsDay - 1]
      : t("subtitleWeekend");

  // The timetable could not be read: said in words, with a retry, and with
  // the child picker still there so the other child can be opened.
  // Without the day's changes it would show a cancelled lesson as taking place.
  if ((schedules.isError && !schedules.data) || (changes.isError && !changes.data)) {
    return shell(
      <ErrorState
        title={t("scheduleErrorTitle", { name: selectedChild?.name ?? "" })}
        message={t("loadErrorMessage")}
        onRetry={() => void Promise.all([schedules.refetch(), changes.refetch()])}
      />,
      { subtitle, actions },
    );
  }

  return shell(
    <div className="flex flex-col gap-6">
      {/* A day off today: named, instead of a progress strip through lessons nobody has */}
      {todayOff && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 }}>
          <Card className="overflow-hidden" data-day-off={todayOff.date}>
            <div className="flex items-center gap-3 p-4">
              <PartyPopper className={`shrink-0 text-primary/60 ${wall ? "size-8" : "size-6"}`} strokeWidth={1.75} />
              <div className="min-w-0">
                <p className={`break-words ${TYPE.rowTitle}`}>{todayOff.holiday || tWidget("noSchoolToday")}</p>
                {todayOff.holiday ? <p className={TYPE.meta}>{tWidget("noSchoolToday")}</p> : null}
              </div>
            </div>
          </Card>
        </motion.div>
      )}

      {!hasTimetable ? (
        <EmptyState
          icon={GraduationCap}
          title={t("noScheduleMessage")}
          action={{ label: t("noScheduleAction"), onClick: () => router.push(editHref), variant: "outline" }}
        />
      ) : (
        <>
          {/* Today's progress strip */}
          {todayLessons.length > 0 && (
            <ProgressStrip
              lessons={todayLessons}
              now={now}
              current={currentLesson}
              style={style}
              formatTime={formatWallClock}
            />
          )}

          <div className={focusDate && !wall ? "grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]" : "grid gap-5"}>
            {focusDate && (
              <FocusDay
                wall={wall}
                title={focusTitle}
                date={focusDate}
                kind={focus}
                rows={periodRows([focusLessons], bells)}
                lessons={focusLessons}
                currentPeriod={focus === "today" ? currentPeriod : null}
                now={now}
                style={style}
                formatTime={formatWallClock}
                packHeading={packHeading}
                pack={pack}
                packed={packedKeys}
                onTogglePacked={togglePacked}
              />
            )}

            <WeekSection
              key={child.id}
              className={`flex min-w-0 flex-col gap-3 ${wall ? "" : "lg:col-start-1 lg:row-start-1"}`}
              child={child}
              rows={timetable}
              breaks={breaks}
              bells={bells}
              dayNames={DAYS}
              firstMonday={weekMonday}
              startsNow={isWeekday}
              todayIndex={currentDayIndex}
              currentPeriod={currentPeriod}
              style={style}
              formatTime={formatWallClock}
            />
          </div>
        </>
      )}
    </div>,
    { subtitle, actions },
  );
}

/** Where today stands: before school, the lesson now and the next, a break, or done. */
function ProgressStrip({
  lessons,
  now,
  current,
  style,
  formatTime,
}: {
  lessons: Lesson[];
  now: string;
  current: Lesson | null;
  style: ReturnType<typeof useSubjectStyle>;
  formatTime: (hhmm: string) => string;
}) {
  const t = useTranslations("schedule");
  const first = lessons[0];
  const last = lessons[lessons.length - 1];
  const isBeforeSchool = now < first.start;
  const isAfterSchool = now > last.end;
  const completed = lessons.filter((l) => now > l.end).length;
  const progress = isAfterSchool
    ? 100
    : isBeforeSchool
      ? 0
      : Math.round(((completed + (current ? 0.5 : 0)) / lessons.length) * 100);
  const nextLesson = !isAfterSchool ? lessons.find((l) => now < l.start) : null;

  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.04 }}>
      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            {isAfterSchool ? (
              <div className="flex items-center gap-2">
                <Badge variant="secondary" className="border-0 bg-emerald-500/15 text-success-strong">
                  {t("endOfSchool")}
                </Badge>
                <span className={TYPE.meta}>{t("endOfSchoolMessage", { count: lessons.length })}</span>
              </div>
            ) : isBeforeSchool ? (
              <div className="flex items-center gap-2">
                <Badge variant="secondary">{t("beforeSchool")}</Badge>
                <span className={TYPE.meta}>{t("firstLessonAt", { time: formatTime(first.start) })}</span>
              </div>
            ) : current ? (
              <div className="flex flex-wrap items-center gap-2">
                <div
                  className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm font-medium"
                  style={{
                    backgroundColor: `${style.color(current.subject)}20`,
                    color: personText(style.color(current.subject)),
                  }}
                >
                  {(() => {
                    const Icon = style.icon(current.subject);
                    return <Icon className="size-3.5" aria-hidden="true" />;
                  })()}
                  {current.subject}
                </div>
                <span className={TYPE.meta}>
                  {t("periodWithTime", { period: current.period, start: formatTime(current.start), end: formatTime(current.end) })}
                </span>
                {nextLesson && (
                  <span className={`hidden sm:inline ${TYPE.meta}`}>
                    &middot; {t("afterCurrent", { subject: nextLesson.subject })}
                  </span>
                )}
              </div>
            ) : nextLesson ? (
              <div className="flex items-center gap-2">
                <Badge variant="secondary">{t("breakBadge")}</Badge>
                <span className={TYPE.meta}>
                  {t.rich("nextPeriod", {
                    subject: nextLesson.subject,
                    time: formatTime(nextLesson.start),
                    bold: (chunks) => <span className="font-medium text-foreground">{chunks}</span>,
                  })}
                </span>
              </div>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="household-count">
              {completed}/{lessons.length}
            </span>
            <div
              className="h-2 flex-1 overflow-hidden rounded-full bg-muted sm:w-36 sm:flex-none"
              role="progressbar"
              aria-valuenow={completed}
              aria-valuemin={0}
              aria-valuemax={lessons.length}
              aria-label={t("progressAria", { completed, total: lessons.length })}
            >
              <motion.div
                className="h-full rounded-full bg-primary"
                initial={{ width: 0 }}
                animate={{ width: `${progress}%` }}
                transition={{ duration: 0.8, ease: "easeOut" }}
              />
            </div>
          </div>
        </div>
      </Card>
    </motion.div>
  );
}
