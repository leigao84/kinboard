/**
 * The next notable event on the family's calendar, for Home's event
 * countdown card: what it counts down to, and how far away it is.
 *
 * "Notable" is a rule about an event's shape, not its content, because the
 * board cannot tell a party from a deadline: an event counts when it is
 * all-day — the family marked the day itself, a birthday, a school break, a
 * renewal that falls due — or when it runs at least a full day, as a trip's
 * rental car and hotel stays do. The week's timed routine (lessons,
 * practices, appointments) never counts, however soon it starts: the card
 * would otherwise spend its life counting down to the next taekwondo class.
 * A timed event that merely crosses midnight (23:59 to 00:01) does not
 * count either — it is the 24-hour span that makes an event a milestone,
 * not the number of calendar dates it touches.
 *
 * Everything is worked out in whole days on the family's clock. An all-day
 * event's days are its own dates, read through lib/all-day.ts like every
 * other reader (#733); a timed event's first day is its start's day on the
 * family's wall (lib/family-wall-time.ts), its last day the day of its
 * final instant — the end minus a hair, so a stay ending at 11:00 on the
 * 29th is last on the 29th. A timed event that is already over is past,
 * even on its last day (the family has checked out); an all-day event is
 * past only once its last day is.
 *
 * The pick, in order: an event under way beats one that starts today,
 * which beats one still to come. Under way, the one that began most
 * recently is what the family is in the middle of (the current hotel stay,
 * not the break it sits inside). Still to come, the soonest day wins; on a
 * tie the longer event wins, so a break beats a reminder noted for the
 * same morning. A tie is broken on the span before the start instant,
 * and start instants are compared only within a kind: an all-day event's
 * start is its day's UTC midnight and a timed one's is its real start,
 * so in a zone ahead of UTC an early timed start would otherwise beat
 * the day's all-day event on the clock alone. Nothing qualifies, nothing
 * is picked: the card is not
 * shown at all rather than showing an empty state on a family board.
 *
 * Two calendars' events never count, whatever their shape: the waste
 * collection's (its days are the waste card's to show) and a public-
 * holiday calendar's — a subscribed "Holidays in ..." calendar is all
 * all-day events, and the card would spend the year counting down to
 * the next public holiday while the family's own trips and breaks
 * waited. A break the family entered itself, on an ordinary calendar,
 * counts as it should.
 */

import { allDayDays } from "@/lib/all-day";
import { deviceTimeZone, familyDayKeyOf, familyTodayKey } from "@/lib/family-wall-time";

/** Days ahead the card looks: further out than this, an event is not yet worth a wall's attention. */
export const EVENT_COUNTDOWN_HORIZON_DAYS = 60;

/** A timed event must run at least this long to count as notable. */
export const EVENT_COUNTDOWN_MIN_SPAN_MS = 24 * 60 * 60 * 1000;

/** The part of an event row the pick reads (the events query's rows fit it). */
export interface EventCountdownEvent {
  title: string;
  start_at: string;
  end_at?: string | null;
  all_day?: boolean | null;
  starts_on?: string | null;
  ends_on?: string | null;
  calendar?: { is_waste_collection?: boolean | null; is_holidays?: boolean | null } | null;
}

export type EventCountdownPick =
  | { state: "upcoming"; title: string; daysUntil: number; startDay: string; lastDay: string }
  | { state: "today"; title: string; startDay: string; lastDay: string }
  | { state: "inProgress"; title: string; day: number; totalDays: number; startDay: string; lastDay: string };

/** A `YYYY-MM-DD` day as a whole number, for day differences. */
const dayNumber = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86_400_000;

interface Candidate {
  pick: EventCountdownPick;
  /** All-day or timed: start instants are only ever compared within a kind (see the tie-breaks). */
  allDay: boolean;
  /** The day it starts, and when on it (an all-day event: its day, at day granularity). */
  startDay: string;
  startMs: number;
  /** Whole days it covers, first to last inclusive. */
  spanDays: number;
}

/**
 * The event Home's countdown card shows at `now`, or null when nothing on
 * the calendar qualifies. `zone` is the family's zone, or undefined for
 * this device's (lib/family-wall-time.ts). `events` is any window that
 * covers the horizon and whatever is under way — Home's shared window
 * (lib/home-data.ts) is the one the card reads; rows outside it are
 * simply never picked.
 */
export function pickEventCountdown(
  events: readonly EventCountdownEvent[] | null | undefined,
  now: Date,
  zone: string | undefined,
  horizonDays: number = EVENT_COUNTDOWN_HORIZON_DAYS,
): EventCountdownPick | null {
  if (!events) return null;
  const today = familyTodayKey(zone, now.getTime());
  const todayNum = dayNumber(today);
  const nowMs = now.getTime();

  let inProgress: Candidate | null = null;
  let startingToday: Candidate | null = null;
  let upcoming: Candidate | null = null;
  let upcomingDays = Number.POSITIVE_INFINITY;

  for (const event of events) {
    if (event.calendar?.is_waste_collection || event.calendar?.is_holidays) continue;

    let startDay: string;
    let lastDay: string;
    let startMs: number;
    if (event.all_day) {
      const days = allDayDays(event, zone ?? deviceTimeZone());
      if (!days) continue;
      startDay = days.first;
      lastDay = days.last;
      if (lastDay < today) continue;
      startMs = dayNumber(startDay) * 86_400_000;
    } else {
      const start = Date.parse(event.start_at);
      const end = Date.parse(event.end_at ?? event.start_at);
      if (Number.isNaN(start) || Number.isNaN(end)) continue;
      if (end - start < EVENT_COUNTDOWN_MIN_SPAN_MS) continue;
      // Already over is past, even part-way through its last day.
      if (end <= nowMs) continue;
      startDay = familyDayKeyOf(start, zone);
      lastDay = familyDayKeyOf(end - 1, zone);
      startMs = start;
    }
    const spanDays = dayNumber(lastDay) - dayNumber(startDay) + 1;

    if (startDay > today) {
      const daysUntil = dayNumber(startDay) - todayNum;
      if (daysUntil > horizonDays) continue;
      const candidate: Candidate = {
        pick: { state: "upcoming", title: event.title, daysUntil, startDay, lastDay },
        allDay: !!event.all_day,
        startDay,
        startMs,
        spanDays,
      };
      if (
        !upcoming ||
        daysUntil < upcomingDays ||
        (daysUntil === upcomingDays &&
          (spanDays > upcoming.spanDays || (spanDays === upcoming.spanDays && startMs < upcoming.startMs)))
      ) {
        upcoming = candidate;
        upcomingDays = daysUntil;
      }
    } else if (startDay === today) {
      const candidate: Candidate = { pick: { state: "today", title: event.title, startDay, lastDay }, allDay: !!event.all_day, startDay, startMs, spanDays };
      if (
        !startingToday ||
        spanDays > startingToday.spanDays ||
        (spanDays === startingToday.spanDays && startMs < startingToday.startMs)
      ) {
        startingToday = candidate;
      }
    } else {
      const candidate: Candidate = {
        pick: {
          state: "inProgress",
          title: event.title,
          day: todayNum - dayNumber(startDay) + 1,
          totalDays: spanDays,
          startDay,
          lastDay,
        },
        allDay: !!event.all_day,
        startDay,
        startMs,
        spanDays,
      };
      // The most recently begun is the one the family is in the middle of;
      // on a tie, the one whose last day comes first. Begun-when is
      // compared only within a kind: an all-day event's start is its
      // day's UTC midnight, a timed one's its real start, and across
      // kinds the two numbers are not the same kind of thing.
      if (
        !inProgress ||
        startDay > inProgress.startDay ||
        (startDay === inProgress.startDay &&
          ((candidate.allDay === inProgress.allDay && startMs > inProgress.startMs) ||
            ((candidate.allDay !== inProgress.allDay || startMs === inProgress.startMs) && lastDay < inProgress.pick.lastDay)))
      ) {
        inProgress = candidate;
      }
    }
  }

  return inProgress?.pick ?? startingToday?.pick ?? upcoming?.pick ?? null;
}
