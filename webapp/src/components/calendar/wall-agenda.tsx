"use client";

import { TYPE } from "@/components/type-scale";
import { addDays } from "date-fns";
import { toLocalDateKey } from "@/lib/local-date";
import { useTranslations } from "next-intl";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formatDay } from "@/lib/format-day";
import { dayListEntries } from "@/lib/calendar-day-list";
import type { CalendarEvent } from "@/lib/calendar-event";
import { DayEventList, DayListSkeleton } from "@/components/calendar/day-list";

interface WallAgendaProps {
  /** The first day shown: the family's today (useToday), the start of that day. */
  from: Date;
  events: CalendarEvent[];
  people: { id: string; name: string; color: string }[] | undefined;
  now: Date;
  onOpenEvent: (event: CalendarEvent) => void;
  state: "loading" | "error" | "ready";
}

export const WALL_AGENDA_DAYS = 7;

/*
  The portrait wall screen in the kitchen opens the calendar on the month,
  and under it today and the six days after: what is on, without a tap. In
  every screen's type sizes (TYPE), not a larger wall scale (owner, 2026-12-10). The day panel beside the
  grid is a desk's; on the wall it was off screen.
*/
export function WallAgenda({ from, events, people, now, onOpenEvent, state }: WallAgendaProps) {
  const t = useTranslations("calendar");
  const intlLocale = useIntlLocale();
  const days = Array.from({ length: WALL_AGENDA_DAYS }, (_, i) => addDays(from, i));

  return (
    // Today across the width, the six days after it two by two: the week fits
    // under the month on a 1080×1920 screen instead of running far below it.
    <section aria-label={t("wall.heading")} className="mt-5 grid grid-cols-2 gap-x-6 gap-y-5" data-wall-agenda>
      {days.map((day, i) => {
        // `from` is today, so the first two days are today and tomorrow.
        const isToday = i === 0;
        const isTomorrow = i === 1;
        const empty = state === "ready" && dayListEntries(events, day).length === 0;
        return (
          <div key={toLocalDateKey(day)} data-wall-day={isToday ? "today" : undefined} className={`min-w-0 ${isToday ? "col-span-2 [&>[data-day-list]]:grid [&>[data-day-list]]:grid-cols-2" : ""}`}>
            <h2 className={`mb-2 flex items-baseline gap-3 ${TYPE.section}`}>
              <span className={isToday ? "text-primary" : undefined}>
                {isToday ? t("todayBadge") : isTomorrow ? t("wall.tomorrow") : day.toLocaleDateString(intlLocale, { weekday: "long" })}
              </span>
              <span className={`font-sans font-normal ${TYPE.meta}`}>{formatDay(day, intlLocale, "dayMonthLong")}</span>
            </h2>
            {state === "loading" ? (
              <DayListSkeleton rows={1} />
            ) : state === "error" ? (
              <p className={TYPE.meta}>{t("dayList.loadFailed")}</p>
            ) : empty ? (
              <p className={TYPE.meta}>{t("wall.nothing")}</p>
            ) : (
              <DayEventList day={day} events={events} people={people} now={now} onOpenEvent={onOpenEvent} size="wall" />
            )}
          </div>
        );
      })}
    </section>
  );
}
