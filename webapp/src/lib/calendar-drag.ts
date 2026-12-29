import type { CalendarEvent } from "@/lib/calendar-event";
import { eventFormFromEvent, eventTimesForSave } from "@/lib/calendar-event-form";

/**
 * The arithmetic of moving an event in the calendar by hand: where it lands,
 * how long it is, and what is saved. Pure; the pointer, touch and keyboard
 * side is components/calendar/event-drag.tsx.
 *
 * Every Date here is the family's wall time (lib/family-wall-time.ts), and
 * lengths are counted on that clock, as the edit form counts them: an event
 * from 14:00 to 15:00 stays that on the day the clocks change. Reading the
 * fields rather than subtracting instants also keeps this device's own clock
 * changes out of it.
 */
export interface Span {
  start: Date;
  end: Date;
}

/** What is being changed: the place, or the start or the end alone. */
export type DragKind = "move" | "start" | "end";

/** Minutes an event moves by, and the least it can last. */
export const DRAG_STEP = 15;
const DAY = 24 * 60;

export const minuteOfDay = (d: Date) => d.getHours() * 60 + d.getMinutes();
const dayNumber = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
/** Whole days from one to the other, by the calendar. */
export const daysBetween = (from: Date, to: Date) => dayNumber(to) - dayNumber(from);
const at = (day: Date, minute: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minute);

/** The length on the clock, in minutes. */
export function spanMinutes({ start, end }: Span): number {
  return daysBetween(start, end) * DAY + minuteOfDay(end) - minuteOfDay(start);
}

export const sameSpan = (a: Span, b: Span) => a.start.getTime() === b.start.getTime() && a.end.getTime() === b.end.getTime();

/** `minute` moved by `delta`, on the quarter hour; one that starts at 14:05 stays there until it is really moved. */
function snapped(minute: number, delta: number): number {
  const to = minute + delta;
  return Math.abs(delta) < DRAG_STEP / 2 && to % DRAG_STEP !== 0 ? minute : Math.round(to / DRAG_STEP) * DRAG_STEP;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** The event on `day`, `delta` minutes from where it was, inside that day: it may end at midnight, not after it. */
export function moveTo(span: Span, day: Date, delta: number): Span {
  const length = spanMinutes(span);
  const from = minuteOfDay(span.start);
  // The last quarter hour it still fits from; one off the quarter that has not moved stays.
  const last = Math.max(0, Math.floor((DAY - length) / DRAG_STEP) * DRAG_STEP);
  const minute = snapped(from, delta);
  const start = at(day, minute === from ? from : clamp(minute, 0, last));
  // Counted from the start as it came out: where this device's clocks skip the hour, a Date has moved on by itself.
  return { start, end: at(day, minuteOfDay(start) + length) };
}

/** The start or the end moved by `delta` minutes, at least a quarter of an hour from the other. */
export function resizeTo(span: Span, kind: "start" | "end", delta: number): Span {
  const from = minuteOfDay(span.start);
  const to = from + spanMinutes(span);
  if (kind === "end") return { start: span.start, end: at(span.start, clamp(snapped(to, delta), Math.min(DAY, from + DRAG_STEP), DAY)) };
  return { start: at(span.start, clamp(snapped(from, delta), 0, Math.max(0, to - DRAG_STEP))), end: span.end };
}

/** Whole days later or earlier; the times of day stay. */
export function shiftDays({ start, end }: Span, days: number): Span {
  const shift = (d: Date, minutes = 0) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, d.getHours(), d.getMinutes() + minutes, d.getSeconds(), d.getMilliseconds());
  const moved = shift(start);
  return { start: moved, end: shift(end, minuteOfDay(moved) - minuteOfDay(start)) };
}

/** One arrow or plus/minus: to the next quarter hour, not a quarter from 14:05. */
export function stepMinutes(minute: number, direction: 1 | -1): number {
  const next = direction > 0 ? Math.floor(minute / DRAG_STEP) * DRAG_STEP + DRAG_STEP : Math.ceil(minute / DRAG_STEP) * DRAG_STEP - DRAG_STEP;
  return next - minute;
}

interface FamilyClock {
  toWall: (instant: Date) => Date;
  fromWall: (wall: Date) => Date;
}

/**
 * A timed span as the family's clock can show it. In the night the clocks go
 * forward 02:30 does not exist: the event then starts an hour later and keeps
 * its length, and an end pulled there is the first time that does exist.
 */
export function onFamilyClock(span: Span, clock: FamilyClock): Span {
  const start = clock.toWall(clock.fromWall(span.start));
  const skipped = daysBetween(span.start, start) * DAY + minuteOfDay(start) - minuteOfDay(span.start);
  if (skipped === 0) return { start: span.start, end: clock.toWall(clock.fromWall(span.end)) };
  return { start, end: new Date(span.end.getFullYear(), span.end.getMonth(), span.end.getDate(), span.end.getHours(), span.end.getMinutes() + skipped) };
}

/** The columns that say when an event is. */
export interface EventTimes {
  start_at: string;
  end_at: string;
  all_day: boolean;
  starts_on: string | null;
  ends_on: string | null;
}

/**
 * What a drop saves, by the edit form's own rule (eventTimesForSave). An end
 * that was not touched keeps its instant: in the hour that comes twice in
 * autumn, its wall time alone would name the other one.
 */
export function timesAfterDrag(
  row: { start_at: string; end_at: string },
  before: Span & { allDay: boolean },
  after: Span,
  fromWall: FamilyClock["fromWall"],
): EventTimes {
  const times = eventTimesForSave(eventFormFromEvent({ ...after, allDay: before.allDay }), fromWall);
  if (before.allDay) return times;
  if (after.start.getTime() === before.start.getTime()) times.start_at = row.start_at;
  if (after.end.getTime() === before.end.getTime()) times.end_at = row.end_at;
  const length = spanMinutes(after);
  if (length > 0 && Date.parse(times.end_at) <= Date.parse(times.start_at)) {
    times.end_at = new Date(Date.parse(times.start_at) + length * 60_000).toISOString();
  }
  return times;
}

/** The first other appointment the same person has during `span`. */
export function clashOf(events: readonly CalendarEvent[], event: Pick<CalendarEvent, "id" | "person_id" | "allDay">, span: Span): CalendarEvent | null {
  if (!event.person_id || event.allDay) return null;
  const others = events.filter(
    (e) => e.id !== event.id && e.person_id === event.person_id && !e.allDay && e.start < span.end && e.end > span.start,
  );
  return others.sort((a, b) => a.start.getTime() - b.start.getTime())[0] ?? null;
}
