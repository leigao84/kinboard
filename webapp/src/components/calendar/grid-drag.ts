"use client";

import { useCallback, useEffect, useState, type ComponentType } from "react";
import type { EventDragLayerProps } from "@/components/calendar/event-drag";
import type { CalendarEvent } from "@/lib/calendar-event";

/** The hours the week shows while an event is held, and how tall one is: the grid must not change under the finger. */
export interface DragHours {
  start: number;
  end: number;
  height: number;
}

/** What the week and month grids need for moving events; left out (a Home box), nothing can be moved. */
export interface GridDrag {
  /** Drawn in every day of the time grid: the held event, on the day it is over. */
  Column: ComponentType<{ dayKey: string; index: number; startHour: number; hourHeight: number }>;
  hours: DragHours | null;
  canMove: (event: Pick<CalendarEvent, "id" | "calendar_id" | "is_holiday">) => boolean;
}

/**
 * Moving events on the calendar page: the state the page itself needs. The
 * code that moves them (event-drag.tsx) is fetched once the page is up, so it
 * is no part of the first load; until then, or when it cannot be fetched,
 * the calendar works as it does without.
 */
export function useGridDrag() {
  const [code, setCode] = useState<{ Layer: ComponentType<EventDragLayerProps>; Column: GridDrag["Column"] } | null>(null);
  useEffect(() => {
    let gone = false;
    import("@/components/calendar/event-drag")
      .then(({ EventDragLayer, DragColumn }) => {
        if (!gone) setCode({ Layer: EventDragLayer, Column: DragColumn });
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, []);

  const [hours, setHours] = useState<DragHours | null>(null);
  const [held, setHeld] = useState(false);
  // Events shown at their new place while they are being saved.
  const [pending, setPending] = useState<ReadonlyMap<string, CalendarEvent>>(() => new Map());
  const showAt = useCallback((event: CalendarEvent) => setPending((prev) => new Map(prev).set(event.id, event)), []);
  const showSaved = useCallback(
    (event: CalendarEvent) =>
      setPending((prev) => {
        // Moved once more meanwhile: that one is still on its way.
        if (prev.get(event.id) !== event) return prev;
        const next = new Map(prev);
        next.delete(event.id);
        return next;
      }),
    [],
  );
  return { code, hours, setHours, setHeld, pending, showAt, showSaved, busy: held || pending.size > 0 };
}
