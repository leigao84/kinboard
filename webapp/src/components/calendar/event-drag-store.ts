import { useSyncExternalStore } from "react";
import type { EventWithCalendar } from "@/hooks/use-queries";
import type { CalendarEvent } from "@/lib/calendar-event";
import type { DragKind, Span } from "@/lib/calendar-drag";

/** An event that has been picked up and not put down yet. */
export interface HeldEvent {
  event: CalendarEvent;
  row: EventWithCalendar;
  span: Span;
  /** "time": in the hour grid, by quarter hours. "day": in the month and the all-day row, by days. */
  mode: "time" | "day";
  kind: DragKind;
  by: "mouse" | "touch" | "keys";
  /** Lifted by a hold; let go again without moving, with its handles; or on the move. */
  phase: "lifted" | "resting" | "moving";
  /** The person's other appointment at that time. */
  clash: CalendarEvent | null;
  /** The edge the pointer is at, where the view moves on. */
  edge: "left" | "right" | null;
  /** Lays it down and opens its details: a tap on the lifted event. */
  open: () => void;
}

/*
  One held event per screen. A store rather than state of the page: a drag
  changes it many times a second, and only the two places that draw it need to
  hear of that, not the page with its forms and lists.
*/
let held: HeldEvent | null = null;
const listeners = new Set<() => void>();

export const heldEvent = () => held;
export function hold(next: HeldEvent | null) {
  held = next;
  listeners.forEach((listener) => listener());
}
export const changeHeld = (change: Partial<HeldEvent>) => {
  if (held) hold({ ...held, ...change });
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useHeldEvent = () => useSyncExternalStore(subscribe, heldEvent, () => null);
