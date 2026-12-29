/**
 * What Home reads, worked out without React (RFC-022 step 2): the one window
 * of events Home asks the server for, how a widget that shows fewer days cuts
 * its own days from it, and which shared queries a set of Home widgets needs.
 * `hooks/use-home-data.ts` runs the queries; this file decides them.
 */
import { addDays, endOfDay } from "date-fns";
import { eventLocalRange } from "@/lib/all-day";
import { EVENT_COUNTDOWN_HORIZON_DAYS } from "@/lib/event-countdown";
import { fromFamilyWall } from "@/lib/family-wall-time";

/**
 * Days after today that Home's events cover, on a Home without the event
 * countdown card: a fortnight. Every view on such a Home -- the Events
 * widget, the bins, the week overview, and later today's strip and the
 * family members' week -- is a slice of it, not a request of its own. A
 * Home with the countdown card among its widgets asks for the card's
 * sixty days instead (homeDataNeeds works the width out for a designed
 * Home, useHomeEvents for the built-in one): the wide window is the price
 * of the card's horizon, paid only by the Homes that turned the card on.
 */
export const HOME_EVENT_DAYS = 14;

/**
 * The Events widgets' own look ahead: a fortnight, whatever the shared
 * window's width. The Events list -- today's card and the designed Home's
 * box alike -- cuts these days out of Home's window with
 * eventsOverlapping, so a wider window behind it (the countdown card's)
 * never stretches the list.
 */
export const UPCOMING_EVENTS_DAYS = 14;

export interface HomeEventWindow {
  /** Start of the family's day, as an ISO instant. */
  startDate: string;
  /** End of the family's day `days` later, as an ISO instant. */
  endDate: string;
}

/**
 * The events window for the family's day, `today` being any moment of it as
 * the family's wall time (a `useToday()` value is its start), `zone` the
 * family's zone or undefined for this device's (lib/family-wall-time.ts).
 * `days` is the window's width -- HOME_EVENT_DAYS, or the countdown card's
 * horizon on a Home that has the card (see homeDataNeeds). The
 * strings are the query key: every Home widget that asks for this window
 * shares one request and one refetch per change, so the strings must come
 * out identical for the whole day.
 */
export function homeEventWindow(today: number | Date, zone: string | undefined, days: number = HOME_EVENT_DAYS): HomeEventWindow {
  const start = new Date(today);
  start.setHours(0, 0, 0, 0);
  return {
    startDate: fromFamilyWall(start, zone).toISOString(),
    endDate: fromFamilyWall(endOfDay(addDays(start, days)), zone).toISOString(),
  };
}

interface Timed {
  start_at: string;
  end_at?: string | null;
  all_day?: boolean | null;
  starts_on?: string | null;
  ends_on?: string | null;
}

/**
 * The events that overlap `[from, to]`, by the rule the events query applies
 * on the server (starts no later than `to`, ends no earlier than `from`), so a
 * widget cutting a shorter window from Home's window gets exactly the rows
 * its own request would have returned. Order is kept. `from` and `to` are the
 * family's wall time, `zone` its zone (lib/family-wall-time.ts).
 */
export function eventsOverlapping<T extends Timed>(
  events: readonly T[] | null | undefined,
  from: Date,
  to: Date,
  zone: string | undefined,
): T[] {
  if (!events) return [];
  const lo = from.getTime();
  const hi = to.getTime();
  return events.filter((event) => {
    // An all-day event over its own dates (#733), a timed one at the
    // family's wall time (#700).
    const range = eventLocalRange(event, zone);
    return range.start.getTime() <= hi && range.end.getTime() >= lo;
  });
}

/** Whether an appointment has ended at the instant `now`. An all-day one lasts its whole day, whatever its stored end. */
export function isOver(event: Pick<Timed, "start_at" | "end_at" | "all_day">, now: number): boolean {
  return !event.all_day && Date.parse(event.end_at ?? event.start_at) <= now;
}

/** Still relevant today on the family clock. All-day rows have inclusive dates
 * even if their stored end instant has passed. Keep the next appointment first. */
export function todayStripEvents<T extends Timed & { calendar?: { is_waste_collection: boolean } | null }>(
  events: readonly T[] | null | undefined,
  today: number,
  zone: string | undefined,
  now: number,
): T[] {
  return eventsOverlapping(events, new Date(today), endOfDay(today), zone)
    .filter((e) => !e.calendar?.is_waste_collection && !isOver(e, now))
    .sort((a, b) => Number(!!a.all_day) - Number(!!b.all_day) || Date.parse(a.start_at) - Date.parse(b.start_at));
}

/** The queries Home's widgets share: each is one request however many widgets read it. */
export interface HomeDataNeeds {
  events: boolean;
  todos: boolean;
  people: boolean;
  birthdays: boolean;
  /** The events window's width in days: the countdown card's horizon on a Home that has the card, HOME_EVENT_DAYS on any other. */
  eventDays: number;
}

export const NO_HOME_DATA: HomeDataNeeds = { events: false, todos: false, people: false, birthdays: false, eventDays: HOME_EVENT_DAYS };

/**
 * Which shared queries each Home widget reads. Widgets not listed read none
 * of them: what they show (weather, shopping, notes, meal plan, timers…) is
 * theirs alone and fetched once whoever renders it. The clock block's parts
 * are here too, under the names RFC-022 §3.2 gives them, because a designed
 * Home places them like any other widget.
 */
const WIDGET_NEEDS: Record<string, Partial<Omit<HomeDataNeeds, "eventDays">>> = {
  upcomingEvents: { events: true, todos: true, people: true },
  eventCountdown: { events: true },
  wasteCollection: { events: true },
  weekOverview: { events: true, todos: true, birthdays: true },
  calendar: { events: true, todos: true, people: true },
  birthday: { birthdays: true, people: true },
  tasks: { todos: true, people: true },
  schedule: { people: true },
  pocketMoney: { people: true },
  creatures: { people: true },
  todayStrip: { events: true, people: true },
  familyMembers: { events: true, todos: true, people: true },
  dayCard: { events: true, todos: true, people: true },
};

/**
 * What a Home showing these widgets has to load. A query no widget on screen
 * reads stays off, so a family that hides the birthdays and the week overview
 * does not fetch birthdays for Home -- the same requests as today, no more.
 * The events window's width is part of what is loaded (eventDays): see
 * homeEventDays.
 */
export function homeDataNeeds(widgets: Iterable<string>): HomeDataNeeds {
  const list = [...widgets];
  const needs = { ...NO_HOME_DATA };
  for (const widget of list) {
    const own = WIDGET_NEEDS[widget];
    if (!own) continue;
    for (const key of Object.keys(own) as (keyof Omit<HomeDataNeeds, "eventDays">)[]) {
      if (own[key]) needs[key] = true;
    }
  }
  needs.eventDays = homeEventDays(list);
  return needs;
}

/**
 * The events window's width for a Home showing these widgets: the
 * countdown card's horizon when the card is among them, the fortnight
 * (HOME_EVENT_DAYS) otherwise -- the wide window is paid only by the
 * Homes that turned the card on.
 */
export function homeEventDays(widgets: Iterable<string>): number {
  for (const widget of widgets) if (widget === "eventCountdown") return EVENT_COUNTDOWN_HORIZON_DAYS;
  return HOME_EVENT_DAYS;
}
