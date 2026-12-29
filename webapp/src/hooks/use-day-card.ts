"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useHasWasteCalendar, wasteCollections } from "@/components/widgets/waste-collection-widget";
import { useTodayMeals } from "@/components/widgets/meal-plan-widget";
import type { HomeData } from "@/hooks/use-home-data";
import { useMinuteClock } from "@/hooks/use-minute-clock";
import { useSchedules, useSetting } from "@/hooks/use-queries";
import { useSchoolBreaks } from "@/hooks/use-school-days";
import { useWasteWords } from "@/hooks/use-waste-words";
import { useWeatherForecast } from "@/hooks/use-weather";
import { dayCard, tabAt, type DayCard, type DayTab } from "@/lib/day-card";
import { toFamilyWall } from "@/lib/family-wall-time";
import { addDays, toLocalDateKey } from "@/lib/local-date";
import { MINUTE_MS } from "@/lib/minute-clock";
import { DEFAULT_PACK_ITEMS, type PackItemConfig } from "@/lib/schedule-pack-items";
import { NEXT_SCHOOL_DAY_HORIZON } from "@/lib/school-day-rule";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { todoSections } from "@/lib/todo-due";

/** A tapped tab goes back to the present after this long without a touch. */
export const BACK_TO_NOW_MS = 60_000;

/** What the card could not read, by name (dayCard.sources in the messages). */
export type DaySource = "events" | "people" | "schedule" | "schoolHolidays" | "todos" | "meals" | "weather";

export interface DayCardState {
  /** Null until everything it speaks about has answered once, a failure included. */
  card: DayCard | null;
  /** The part of the day it is now, for the title while the rest is loading. */
  now: DayTab;
  failed: DaySource[];
  pick: (tab: DayTab) => void;
  /** Someone is at the card: the minute starts again. */
  touch: () => void;
}

/**
 * The day card's data (lib/day-card.ts decides, components/day-card.tsx
 * draws): Home's shared rows and the queries the timetable, the meal plan,
 * the bins and the weather on Home use already, under the same keys. It asks
 * for nothing on a timer of its own; the board's minute tick moves it on.
 */
export function useDayCard(home: HomeData): DayCardState {
  const { events, eventsError, todos, todosError, people, peopleError, today, zone } = home;
  const minute = useMinuteClock() * MINUTE_MS;
  const schedules = useSchedules();
  const packItems = useSetting<PackItemConfig[]>(SETTINGS_KEYS.schedulePackItems, DEFAULT_PACK_ITEMS);
  const todayKey = toLocalDateKey(new Date(today));
  // The timetable card's window, so it is one request with it.
  const { breaks, unread: breaksUnread, failed: breaksFailed } = useSchoolBreaks(todayKey, addDays(todayKey, NEXT_SCHOOL_DAY_HORIZON));
  const meals = useTodayMeals();
  const hasWasteCalendar = useHasWasteCalendar();
  const wasteWords = useWasteWords();
  const { data: forecast, isError: forecastError } = useWeatherForecast();

  const [picked, setPicked] = useState<DayTab | null>(null);
  const [touched, setTouched] = useState(0);
  const touch = useCallback(() => setTouched((n) => n + 1), []);
  useEffect(() => {
    if (!picked) return;
    const timer = setTimeout(() => setPicked(null), BACK_TO_NOW_MS);
    return () => clearTimeout(timer);
  }, [picked, touched]);

  const wall = useMemo(() => toFamilyWall(minute, zone), [minute, zone]);
  const now = tabAt(wall);
  const pick = useCallback((tab: DayTab) => setPicked(tab === now ? null : tab), [now]);

  const failed: DaySource[] = [];
  if (!events && eventsError) failed.push("events");
  if (!people && peopleError) failed.push("people");
  if (!schedules.data && schedules.isError) failed.push("schedule");
  if (breaksFailed) failed.push("schoolHolidays");
  if (!todos && todosError) failed.push("todos");
  if (meals.unread && meals.isError) failed.push("meals");
  if (!forecast && forecastError) failed.push("weather");

  // The weather is not waited for: a line of it may come later, and changes nothing else.
  const waiting =
    minute === 0 ||
    (!events && !eventsError) ||
    (!people && !peopleError) ||
    (!schedules.data && !schedules.isError) ||
    (breaksUnread && !breaksFailed) ||
    (!todos && !todosError) ||
    (meals.unread && !meals.isError) ||
    (packItems.data === undefined && !packItems.isError);

  const dinners = useMemo(() => meals.todayMeals.filter((m) => m.meal_type === "dinner"), [meals.todayMeals]);
  const dinnerLabel = meals.mealTypeLabels.dinner;

  const card = useMemo(() => {
    if (waiting) return null;
    const { counts } = todoSections(todos ?? [], new Date(minute), todayKey, zone);
    return dayCard(
      {
        now: minute,
        wall,
        zone,
        people: people ?? [],
        schedules: schedules.data ?? [],
        breaks,
        packItems: packItems.data ?? DEFAULT_PACK_ITEMS,
        events: events ?? [],
        waste: wasteCollections(events, today, zone, hasWasteCalendar, wasteWords),
        dinner: dinners.length > 0
          ? {
              id: dinners[0].id,
              title: dinners.map((m) => m.recipe?.title || m.note || dinnerLabel).join(", "),
              minutes: dinners.length === 1 ? (dinners[0].recipe?.total_time_minutes ?? null) : null,
            }
          : null,
        openTodos: counts.today + counts.overdue,
        forecast: forecast ?? null,
      },
      picked,
    );
  }, [waiting, todos, minute, todayKey, zone, wall, people, schedules.data, breaks, packItems.data, events, today, hasWasteCalendar, wasteWords, dinners, dinnerLabel, forecast, picked]);

  return { card, now, failed, pick, touch };
}
