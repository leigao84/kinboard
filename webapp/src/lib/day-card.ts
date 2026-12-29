import type { SignalSchoolBreak } from "@/lib/attention/types";
import { eventLocalRange } from "@/lib/all-day";
import { isOver } from "@/lib/home-data";
import { addDays, toLocalDateKey } from "@/lib/local-date";
import { packItemsForSubject, type PackItemConfig } from "@/lib/schedule-pack-items";
import { dayOfWeekOf, schoolDayStatusOn } from "@/lib/school-day-rule";
import type { WasteTypeId } from "@/lib/waste-types";
import { RAIN_SLOT, SLOT_MS } from "@/lib/weather-effects";

/**
 * What matters at this time of day, for one card at a fixed place on Home:
 * in the morning when school starts, what goes in the bag and which bin is
 * out; in the afternoon what is still to come; in the evening dinner and
 * tomorrow's start; late in the evening tomorrow's start alone. The other
 * cards never move for it.
 *
 * Pure: it picks and orders, the card (components/day-card.tsx) puts it into
 * words. Every time is the family's (lib/family-wall-time.ts).
 */

/** The family's switch for the card on the built-in Home (SETTINGS_KEYS.dayCard). */
export interface DayCardSetting {
  show: boolean;
}
export const DEFAULT_DAY_CARD: DayCardSetting = { show: true };

/** The three tabs. Late evening has none: it is the evening's, drawn quieter. */
export type DayTab = "morning" | "afternoon" | "evening";

const HOURS = { morning: 4, afternoon: 11, evening: 17, night: 21 } as const;
/** Dinner is over by then. */
const DINNER_UNTIL = 20;
/** A chance of rain worth a line, percent. */
const RAIN_CHANCE = 50;
/** Up to this chance the day is called dry; between the two nothing is said. */
const DRY_CHANCE = 20;
export const BIG_ITEMS = 2;
export const LINES = 3;

export interface DayPerson {
  id: string;
  name: string;
  color?: string | null;
  avatar_url?: string | null;
  is_child?: boolean | null;
}

interface DayEvent {
  id: string;
  title: string;
  start_at: string;
  end_at?: string | null;
  all_day?: boolean | null;
  starts_on?: string | null;
  ends_on?: string | null;
  person_id?: string | null;
  calendar?: { person_id?: string | null; is_waste_collection?: boolean | null; is_holidays?: boolean | null } | null;
}

export interface DaySources {
  /** Now, as an instant and as the family's wall time. */
  now: number;
  wall: Date;
  zone: string | undefined;
  people: readonly DayPerson[];
  schedules: readonly { person_id: string; day_of_week: number; time_slots?: unknown }[];
  breaks: readonly SignalSchoolBreak[];
  packItems: PackItemConfig[];
  events: readonly DayEvent[];
  /** The waste card's list (wasteCollections): the next collection of each bin, `id` beginning with its event's. */
  waste: readonly { id: string; title: string; type: WasteTypeId | null; daysUntil: number }[];
  dinner: { id: string; title: string; minutes: number | null } | null;
  /** Tasks due today or overdue. */
  openTodos: number;
  forecast: {
    hourly: readonly { at?: number; conditionMain?: string; precipProbability: number }[];
    daily: readonly { date: string; tempMin: number; tempMax: number; precipProbability: number; conditionMain?: string }[];
  } | null;
}

export type DayItem =
  | {
      kind: "school";
      key: string;
      /** "HH:MM", the first lesson. */
      time: string;
      children: DayPerson[];
      /** What each child has to pack; children with nothing to pack are not in it. */
      pack: { name: string; items: string[] }[];
      /** Children whose school starts later that day, when there is no room for a time of their own. */
      later: { child: DayPerson; time: string }[];
      tomorrow: boolean;
    }
  | {
      kind: "event";
      key: string;
      id: string;
      title: string;
      start: Date;
      allDay: boolean;
      person: DayPerson | null;
      /** Minutes until it starts, today and within an hour and a half. */
      minutesAway: number | null;
      tomorrow: boolean;
    }
  | { kind: "dinner"; key: string; id: string; title: string; minutes: number | null }
  | { kind: "waste"; key: string; bins: { title: string; type: WasteTypeId | null }[]; when: "today" | "tonight" | "tomorrow" }
  | { kind: "rain"; key: string; at: Date | null }
  | { kind: "temperatures"; key: string; min: number; max: number; sky: "rain" | "snow" | "dry" | null }
  | { kind: "todos"; key: string; count: number };

export type BigItem = Extract<DayItem, { kind: "school" | "event" | "dinner" }>;

type EventItem = Extract<DayItem, { kind: "event" }>;

export interface DayCard {
  tab: DayTab;
  /** "thisMorning" and "tomorrowMorning" become "wholeDay" and "tomorrow" when a free day only starts at noon. */
  title: "beforeSchool" | "thisMorning" | "wholeDay" | "tomorrowMorning" | "tomorrow" | "today" | "tomorrowAfternoon" | "evening";
  /** Late in the evening and at night: the same card, drawn quieter. */
  quiet: boolean;
  /**
   * At most two, with a large time or name. Empty only when the part of the
   * day has no appointment at all, whole days included: the card says so then.
   */
  big: BigItem[];
  /** The rest, most urgent first; the card shows as many as fit, LINES at most. */
  lines: DayItem[];
}

/** The tab for this hour. After midnight it is still the evening's: nobody's morning starts at one. */
export function tabAt(wall: Date): DayTab {
  const h = wall.getHours();
  if (h >= HOURS.evening || h < HOURS.morning) return "evening";
  return h < HOURS.afternoon ? "morning" : "afternoon";
}

const pad = (n: number) => String(n).padStart(2, "0");
const timeOf = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** School on `day`, one entry per starting time, earliest first; none on a day off. */
function schoolOn(src: DaySources, day: string, tomorrow: boolean): Extract<DayItem, { kind: "school" }>[] {
  if (!schoolDayStatusOn(day, src.breaks).school_day) return [];
  const dow = dayOfWeekOf(day);
  const starts = new Map<string, Extract<DayItem, { kind: "school" }>>();
  for (const child of src.people) {
    if (!child.is_child) continue;
    const slots = src.schedules.find((s) => s.person_id === child.id && s.day_of_week === dow)?.time_slots;
    if (!Array.isArray(slots)) continue;
    const lessons = slots.filter(
      (s): s is { start: string; subject: string } => !!s && /^\d{2}:\d{2}$/.test(s.start) && typeof s.subject === "string" && s.subject.trim() !== "",
    );
    if (lessons.length === 0) continue;
    const time = lessons.reduce((first, l) => (l.start < first ? l.start : first), lessons[0].start);
    const items = [...new Set(lessons.flatMap((l) => packItemsForSubject(l.subject.trim(), src.packItems)))];
    const entry = starts.get(time) ?? { kind: "school", key: `school:${day}:${time}`, time, children: [], pack: [], later: [], tomorrow };
    entry.children.push(child);
    if (items.length > 0) entry.pack.push({ name: child.name, items });
    starts.set(time, entry);
  }
  return [...starts.values()].sort((a, b) => a.time.localeCompare(b.time));
}

/** One item for the whole of a day's school, where there is room for one: the first start, and who starts later. */
function oneSchool(school: ReturnType<typeof schoolOn>): ReturnType<typeof schoolOn> {
  const [first, ...others] = school;
  if (!first) return [];
  return [{ ...first, later: others.flatMap((o) => o.children.map((child) => ({ child, time: o.time }))), pack: school.flatMap((s) => s.pack) }];
}

/**
 * The appointments on `day` that are not over, earliest first. Whole days
 * stand apart, and with them an appointment of several days that is under way
 * at noon: its starting time is not one of today's.
 */
function eventsOn(src: DaySources, day: string, tomorrow: boolean) {
  const timed: EventItem[] = [];
  const allDay: EventItem[] = [];
  const noon = new Date(`${day}T12:00:00`).getTime();
  for (const event of src.events) {
    if (event.calendar?.is_waste_collection || event.calendar?.is_holidays || isOver(event, src.now)) continue;
    // Without a waste calendar the bins are read from any calendar: that entry has its own line.
    if (event.all_day && src.waste.some((w) => w.id.startsWith(`${event.id}:`))) continue;
    const { start, end } = eventLocalRange(event, src.zone);
    const from = toLocalDateKey(start);
    const whole = event.all_day ? from <= day && toLocalDateKey(end) >= day : from < day && end.getTime() > noon;
    if (!whole && (event.all_day || from !== day)) continue;
    const personId = event.person_id || event.calendar?.person_id;
    const away = Math.ceil((Date.parse(event.start_at) - src.now) / 60_000);
    (whole ? allDay : timed).push({
      kind: "event",
      key: `event:${event.id}`,
      id: event.id,
      title: event.title,
      start,
      allDay: whole,
      person: src.people.find((p) => p.id === personId) ?? null,
      minutesAway: !tomorrow && !whole && away > 0 && away <= 90 ? away : null,
      tomorrow,
    });
  }
  timed.sort((a, b) => a.start.getTime() - b.start.getTime());
  return { timed, allDay };
}

function wasteLine(src: DaySources, daysUntil: number, when: "today" | "tonight" | "tomorrow"): DayItem[] {
  const bins = src.waste.filter((w) => w.daysUntil === daysUntil).map(({ title, type }) => ({ title, type }));
  return bins.length > 0 ? [{ kind: "waste", key: "waste", bins, when }] : [];
}

/** When rain is likely today, from the slot under way on. */
function rainLine(src: DaySources): DayItem[] {
  const day = toLocalDateKey(src.wall);
  for (const slot of src.forecast?.hourly ?? []) {
    if (typeof slot.at !== "number" || slot.at + SLOT_MS <= src.now) continue;
    if (!RAIN_SLOT.has(slot.conditionMain ?? "") || slot.precipProbability < RAIN_CHANCE) continue;
    const at = new Date(src.wall.getTime() + (slot.at - src.now));
    if (toLocalDateKey(slot.at <= src.now ? src.wall : at) !== day) return [];
    return [{ kind: "rain", key: "rain", at: slot.at <= src.now ? null : at }];
  }
  return [];
}

function temperatureLine(src: DaySources, day: string): DayItem[] {
  const f = src.forecast?.daily.find((d) => d.date === day);
  if (!f) return [];
  const sky = f.precipProbability >= RAIN_CHANCE ? (f.conditionMain === "Snow" ? "snow" : "rain") : f.precipProbability <= DRY_CHANCE ? "dry" : null;
  return [{ kind: "temperatures", key: "temperatures", min: Math.round(f.tempMin), max: Math.round(f.tempMax), sky }];
}

const todosLine = (src: DaySources): DayItem[] => (src.openTodos > 0 ? [{ kind: "todos", key: "todos", count: src.openTodos }] : []);
const dinnerItem = (src: DaySources): Extract<DayItem, { kind: "dinner" }>[] =>
  src.dinner ? [{ kind: "dinner", key: "dinner", ...src.dinner }] : [];

const startOf = (item: BigItem): string => (item.kind === "school" ? item.time : item.kind === "event" ? timeOf(item.start) : "");
const byStart = (a: BigItem, b: BigItem) => startOf(a).localeCompare(startOf(b));

/**
 * Where whole days go. With nothing else to show large they are the large
 * items. Otherwise the first one leads the lines, the rest stand between the
 * two groups: only LINES are drawn, and a day's own appointment must not lose
 * its place to tasks, bins and weather.
 */
function withWholeDays(big: BigItem[], allDay: EventItem[], before: DayItem[], after: DayItem[]): Pick<DayCard, "big" | "lines"> {
  if (big.length === 0) return { big: allDay.slice(0, BIG_ITEMS), lines: [...before, ...allDay.slice(BIG_ITEMS), ...after] };
  return { big, lines: [...allDay.slice(0, 1), ...before, ...allDay.slice(1), ...after] };
}

function morning(src: DaySources, tomorrow: boolean): Pick<DayCard, "title" | "big" | "lines"> {
  const today = toLocalDateKey(src.wall);
  const day = tomorrow ? addDays(today, 1) : today;
  // School that has begun is no longer something to get ready for.
  const starts = schoolOn(src, day, tomorrow).filter((s) => tomorrow || s.time > timeOf(src.wall));
  const { timed, allDay } = eventsOn(src, day, tomorrow);
  const early = timed.filter((e) => e.start.getHours() < 12);
  // The night before, an early appointment stands beside school; in the morning each child's start does.
  const school = tomorrow && early.length > 0 ? oneSchool(starts) : starts;
  const events = early.length > 0 || school.length > 0 ? early : timed.slice(0, BIG_ITEMS);
  const picked: BigItem[] = [...school, ...events];
  const later = school.length === 0 && early.length === 0 && (picked.length > 0 || allDay.length > 0);
  return {
    title: tomorrow ? (later ? "tomorrow" : "tomorrowMorning") : school.length > 0 ? "beforeSchool" : later ? "wholeDay" : "thisMorning",
    ...withWholeDays(
      picked.slice(0, BIG_ITEMS).sort(byStart),
      allDay,
      [
        ...picked.slice(BIG_ITEMS),
        ...wasteLine(src, tomorrow ? 1 : 0, tomorrow ? "tomorrow" : "today"),
        ...(tomorrow ? temperatureLine(src, day) : rainLine(src)),
      ],
      tomorrow ? [] : todosLine(src),
    ),
  };
}

function afternoon(src: DaySources, tomorrow: boolean, ahead: boolean): Pick<DayCard, "big" | "lines"> {
  const today = toLocalDateKey(src.wall);
  const day = tomorrow ? addDays(today, 1) : today;
  const { timed, allDay } = eventsOn(src, day, tomorrow);
  const events = timed.filter((e) => !(tomorrow || ahead) || e.start.getHours() >= HOURS.afternoon);
  if (tomorrow) {
    return withWholeDays(events.slice(0, BIG_ITEMS), allDay, events.slice(BIG_ITEMS), temperatureLine(src, day));
  }
  const picked: BigItem[] = [...events.slice(0, BIG_ITEMS), ...dinnerItem(src)];
  return withWholeDays(
    picked.slice(0, BIG_ITEMS),
    allDay,
    [...events.slice(BIG_ITEMS), ...todosLine(src), ...picked.slice(BIG_ITEMS), ...wasteLine(src, 1, "tonight"), ...rainLine(src)],
    [],
  );
}

function evening(src: DaySources, ahead: boolean): Pick<DayCard, "big" | "lines"> {
  const today = toLocalDateKey(src.wall);
  const next = addDays(today, 1);
  const { timed, allDay: wholeToday } = eventsOn(src, today, false);
  const tonight = timed.filter((e) => !ahead || e.start.getHours() >= HOURS.evening);
  const dinner = src.wall.getHours() < DINNER_UNTIL ? dinnerItem(src) : [];
  // One place for school tomorrow, so the evening keeps the other.
  const school = oneSchool(schoolOn(src, next, true));
  const { timed: events, allDay: wholeTomorrow } = eventsOn(src, next, true);
  // What is on tonight and still under way tomorrow is named once, as tonight's.
  const named = new Set([...tonight, ...wholeToday].map((e) => e.id));
  const allDay = [...wholeToday, ...wholeTomorrow.filter((e) => !named.has(e.id))];
  const here: BigItem[] = [...tonight, ...dinner];
  const there: BigItem[] = [...school, ...events];
  const tonightFirst = here.slice(0, there.length > 0 ? 1 : BIG_ITEMS);
  const big = [...tonightFirst, ...there.slice(0, BIG_ITEMS - tonightFirst.length).sort(byStart)];
  const left = (list: BigItem[]) => list.filter((item) => !big.includes(item));
  return withWholeDays(
    big,
    allDay,
    [...left(here), ...wasteLine(src, 1, "tonight"), ...left(there).slice(0, 1), ...todosLine(src)],
    temperatureLine(src, next),
  );
}

/**
 * The card at this moment, or, with `picked`, what a tapped tab shows: the
 * part of the day still to come. A part that is over today is tomorrow's.
 */
export function dayCard(src: DaySources, picked: DayTab | null = null): DayCard {
  const hour = src.wall.getHours();
  const current = tabAt(src.wall);
  const tab = picked ?? current;
  const small = hour < HOURS.morning;
  const night = small || hour >= HOURS.night;
  if (tab === "evening" && !night) return { tab, title: "evening", quiet: false, ...evening(src, current !== "evening") };
  if (tab === "afternoon") {
    const tomorrow = hour >= HOURS.evening;
    return { tab, title: tomorrow ? "tomorrowAfternoon" : "today", quiet: false, ...afternoon(src, tomorrow, current !== "afternoon") };
  }
  // The morning, and the night, which looks at the same: the next morning there is.
  const tomorrow = !small && hour >= HOURS.afternoon;
  return { tab, quiet: night && tab === current, ...morning(src, tomorrow) };
}
