"use client";

import { toast } from "sonner";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { EventChangedError, useUpdateEvent, useUpdateEventSeries, type EventWithCalendar } from "@/hooks/use-queries";
import type { FamilyTime } from "@/hooks/use-family-time";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useTimeFormat } from "@/hooks/use-time-format";
import { daysBetween, timesAfterDrag, type EventTimes, type Span } from "@/lib/calendar-drag";
import { lastCoveredInstant, spansSeveralDays, type CalendarEvent } from "@/lib/calendar-event";
import { createClient } from "@/lib/db/client";
import { familyNow, toFamilyWall } from "@/lib/family-wall-time";
import { formatDay } from "@/lib/format-day";
import { toLocalDateKey } from "@/lib/local-date";
import { readFrom, takeBack, type SeriesDays, type SeriesOccurrence } from "@/lib/series-undo";
import { showUndoToast } from "@/lib/undo-toast";
import { useFamilyStore } from "@/stores/family-store";

export interface EventMove {
  event: CalendarEvent;
  /** The row the event was drawn from when it was picked up. */
  row: EventWithCalendar;
  after: Span;
}

/** The calendar page's question for a repeating event; `cancel` when it is closed without an answer. */
export type AskScope = (ask: { kind: "edit"; run: (scope: "this" | "following" | "all") => Promise<void>; cancel: () => void }) => void;

type Undo = () => Promise<void>;

const db = () => createClient();

async function readSeries(id: string) {
  const { data, error } = await db()
    .from("event_series")
    .select("title, location, person_id, rule, time_zone, first_start_at, first_end_at, all_day, skipped_days, revision")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new EventChangedError();
  return data;
}
type Series = Awaited<ReturnType<typeof readSeries>>;

/** What "All events" sends besides the times: the series' own fields, so an occurrence with a title of its own does not rename the rest. */
const fieldsOf = ({ title, location, person_id }: Series) => ({ title, location, person_id });

/** The series' days as they are now, as far as a move reaches (lib/series-undo.ts). */
async function readDays(id: string, from: string): Promise<SeriesDays> {
  const { data, error } = await db()
    .from("events")
    .select("id, series_day, start_at, end_at, series_exception")
    .eq("series_id", id)
    .gte("series_day", from)
    .order("series_day");
  if (error) throw error;
  return { skipped: (await readSeries(id)).skipped_days, rows: data as SeriesOccurrence[] };
}

/**
 * Saves an event that was moved by hand, with the mutations the edit form
 * uses, so Google, CalDAV and "not sent" notes work the same way. Only its
 * times go out, and only while it is still where it was picked up.
 */
export function useMoveEvent({ familyTime, askScope, showAt, showSaved, onSettled }: {
  familyTime: FamilyTime;
  askScope: AskScope;
  showAt: (event: CalendarEvent) => void;
  showSaved: (event: CalendarEvent) => void;
  /** The event is where it now belongs; `putBack` when that is its old place. */
  onSettled: (event: CalendarEvent, putBack: boolean) => void;
}) {
  const t = useTranslations("calendar.drag");
  const tCommon = useTranslations("common");
  const intlLocale = useIntlLocale();
  const { formatTime } = useTimeFormat();
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();
  const updateEvent = useUpdateEvent();
  const updateSeries = useUpdateEventSeries();

  const day = (d: Date) => formatDay(d, intlLocale, "dayMonth");
  const whereNow = (event: CalendarEvent) => {
    if (spansSeveralDays(event)) return t("movedDays", { title: event.title, from: day(event.start), to: day(lastCoveredInstant(event)) });
    if (event.allDay) return t("movedDay", { title: event.title, day: day(event.start) });
    return t("moved", { title: event.title, day: day(event.start), start: formatTime(event.start), end: formatTime(event.end) });
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["events", family?.id ?? ""] });

  /** One event, whose undo is guarded by what the save left behind. */
  const moveOne = async (row: EventWithCalendar, times: EventTimes) => {
    const saved = await updateEvent.mutateAsync({ id: row.id, ...times, onlyIf: { start_at: row.start_at, end_at: row.end_at } });
    return async () => {
      await updateEvent.mutateAsync({
        id: row.id,
        start_at: row.start_at,
        end_at: row.end_at,
        all_day: row.all_day,
        starts_on: row.starts_on,
        ends_on: row.ends_on,
        onlyIf: { start_at: saved.start_at, end_at: saved.end_at },
      });
    };
  };

  const moveAll = async (seriesId: string, row: EventWithCalendar, times: EventTimes) => {
    const series = await readSeries(seriesId);
    const { data: now, error } = await db().from("events").select("start_at, end_at, series_day").eq("id", row.id).maybeSingle();
    if (error) throw error;
    if (!now?.series_day || now.start_at !== row.start_at || now.end_at !== row.end_at) throw new EventChangedError();
    const zone = series.time_zone;
    const shift = daysBetween(toFamilyWall(row.start_at, zone), toFamilyWall(times.start_at, zone));
    const today = () => toLocalDateKey(familyNow(zone));
    const from = readFrom(now.series_day, shift, today());
    const before = await readDays(seriesId, from);
    const wayBack = async () => takeBack({ series, before, after: await readDays(seriesId, from), shift, from, today: today() });
    const change = { series_id: seriesId, ...fieldsOf(series) };
    await updateSeries.mutateAsync({ ...change, occurrence_id: row.id, start_at: times.start_at, end_at: times.end_at, all_day: times.all_day });
    // An occurrence changed on its own before is left alone by the series: it goes where it was dropped by itself.
    const undoOne = row.series_exception ? await moveOne(row, times) : null;
    // Saved it is; without a way back to exactly what was there, no undo is offered.
    // A read that fails is tried again: it is no reason to say single days are in the way.
    if (!(await wayBack().catch(wayBack).catch(() => null))) return null;
    return async () => {
      if ((await readSeries(seriesId)).revision !== series.revision + 1) throw new EventChangedError();
      const back = await wayBack();
      if (!back) throw new EventChangedError();
      await undoOne?.();
      await updateSeries.mutateAsync({ ...change, ...back });
    };
  };

  return ({ event, row, after }: EventMove) => {
    const times = timesAfterDrag(row, event, after, familyTime.fromWall);
    const shown: CalendarEvent = event.allDay
      ? { ...event, ...after }
      : { ...event, start: familyTime.toWall(times.start_at), end: familyTime.toWall(times.end_at) };
    showAt(shown);

    const save = async (write: () => Promise<Undo | null>) => {
      let undo: Undo | null;
      try {
        // React Query would hold the save until the network is back, and the event with it.
        if (!onlineManager.isOnline()) throw new Error("offline");
        undo = await write();
      } catch (error) {
        console.warn("Moving the event failed:", error);
        toast.error(t(error instanceof EventChangedError ? "changed" : "failed", { title: event.title }));
        showSaved(shown);
        onSettled(event, true);
        void refresh();
        return;
      }
      const toastId = `event-moved-${event.id}`;
      if (!undo) {
        // The undo of the move before this one goes too.
        toast.dismiss(toastId);
        toast(whereNow(shown), { description: t("noUndo"), duration: 6000 });
      } else {
        const takeItBack = undo;
        showUndoToast({
          id: toastId,
          message: whereNow(shown),
          undoLabel: tCommon("undo"),
          errorMessage: tCommon("undoFailed"),
          onUndo: async () => {
            const back = { ...event };
            showAt(back);
            try {
              await takeItBack();
            } catch (error) {
              if (!(error instanceof EventChangedError)) throw error;
              toast.error(t("changed", { title: event.title }));
            } finally {
              await refresh();
              showSaved(back);
            }
          },
        });
      }
      onSettled(shown, false);
      await refresh();
      showSaved(shown);
    };

    const seriesId = event.series_id;
    if (!seriesId) return void save(() => moveOne(row, times));
    askScope({
      kind: "edit",
      run: (scope) => save(() => (scope === "this" ? moveOne(row, times) : moveAll(seriesId, row, times))),
      cancel: () => {
        showSaved(shown);
        onSettled(event, true);
      },
    });
  };
}
