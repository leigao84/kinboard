"use client";

import { useMemo } from "react";
import { useBirthdays, useEvents, usePeople, useSetting, useTodos } from "./use-queries";
import { useToday } from "./use-today";
import { useFamilyDisplayZone } from "./use-family-time";
import { homeEventDays, homeEventWindow, type HomeDataNeeds } from "@/lib/home-data";
import { DEFAULT_WIDGET_VISIBILITY, type WidgetVisibility } from "@/types/widgets";

/**
 * Home's events: today and the next fortnight of days, one request under
 * one query key for every widget that reads it (RFC-022 step 2) -- or the
 * event countdown card's sixty days, on a Home that has the card: the
 * window is as wide as the widest widget on the Home and no wider, so a
 * board that never turned the card on does not pay for its horizon. A
 * widget that shows fewer days cuts them with `eventsOverlapping` instead
 * of asking for its own window -- a window of its own is a second request
 * on load and a second refetch on every change to any event, which on the
 * Pi is the cost that matters.
 *
 * The width is passed by whoever knows the Home's widgets (`useHomeData`,
 * from homeDataNeeds, for a designed Home or the layout editor); called
 * without one, the built-in Home's widget visibility setting is the
 * widget list, and it decides here.
 *
 * The window follows the local day (`useToday`), so a kiosk left on for a
 * week is not still asking for the window it started in.
 */
export function useHomeEvents(options?: { enabled?: boolean; days?: number }) {
  const today = useToday();
  const zone = useFamilyDisplayZone();
  const { data: visibility } = useSetting<WidgetVisibility>("widget_visibility", DEFAULT_WIDGET_VISIBILITY);
  const days = options?.days ?? homeEventDays(visibility?.eventCountdown ? ["eventCountdown"] : []);
  const { startDate, endDate } = useMemo(() => homeEventWindow(today, zone, days), [today, zone, days]);
  const query = useEvents(startDate, endDate, { enabled: options?.enabled });
  return { today, zone, startDate, endDate, ...query };
}

/**
 * Everything Home's widgets read in common, from one call: the events window,
 * the tasks, the people and the birthdays. Each is the same query the widgets
 * already use, under the same key, so a widget that still calls its own hook
 * and a widget reading this share one request -- this adds none.
 *
 * `needs` (see `homeDataNeeds`) switches off what no widget on screen reads;
 * left out, everything is loaded. Meant to be called once per Home, by
 * whoever renders it, and handed to the widgets in their boxes through
 * `HomeDataProvider` -- the counterpart of `useScreensaverData`.
 *
 * The result is memoised: it changes only when one of its fields does.
 */
export function useHomeData(needs?: Partial<HomeDataNeeds>) {
  const want = (key: "events" | "todos" | "people" | "birthdays") => needs?.[key] ?? true;
  const events = useHomeEvents({ enabled: want("events"), days: needs?.eventDays });
  const todos = useTodos({ enabled: want("todos") });
  const people = usePeople({ enabled: want("people") });
  const birthdays = useBirthdays({ enabled: want("birthdays") });

  const { today, zone, startDate, endDate } = events;
  const { data: eventRows, isLoading: eventsLoading, isError: eventsError } = events;
  const { data: todoRows, isLoading: todosLoading, isError: todosError } = todos;
  const { data: peopleRows, isLoading: peopleLoading, isError: peopleError } = people;
  const { data: birthdayRows, isLoading: birthdaysLoading, isError: birthdaysError } = birthdays;

  return useMemo(
    () => ({
      /** Start of the family's day (ms, wall time), as `useToday` gives it. */
      today,
      /** The family's zone, or undefined for this device's (useFamilyDisplayZone). */
      zone,
      eventWindow: { startDate, endDate },
      events: eventRows,
      eventsLoading,
      eventsError,
      todos: todoRows,
      todosLoading,
      todosError,
      people: peopleRows,
      peopleLoading,
      peopleError,
      birthdays: birthdayRows,
      birthdaysLoading,
      birthdaysError,
    }),
    [
      today, zone, startDate, endDate,
      eventRows, eventsLoading, eventsError,
      todoRows, todosLoading, todosError,
      peopleRows, peopleLoading, peopleError,
      birthdayRows, birthdaysLoading, birthdaysError,
    ],
  );
}

export type HomeData = ReturnType<typeof useHomeData>;
