import { createAdminClient } from "@/lib/db/server";
import { VISIBLE_CALENDARS } from "@/lib/google-calendar-reconcile";
import {
  DEFAULT_PACK_ITEMS,
  PACK_ITEMS_SETTING_KEY,
  packItemsForSubject,
  type PackItemConfig,
} from "@/lib/schedule-pack-items";
import { fetchHome, fetchVehicles, fetchWeather } from "./external-signals";
import { familyHolidayRegion, readFamilyTimeZone } from "@/lib/family-time";
import { zonedWallTimeToUtc } from "@/lib/integration-event-input";
import { errorText } from "@/lib/api-error";
import { calendarDayKey, calendarDayOf, nextBirthdayOn } from "@/lib/birthday";
import { addDays, dayOfWeekOf, fetchSchoolBreaks as fetchSchoolBreaksBetween, lessonsOnDays, localDayString } from "@/lib/school-days";
import type {
  SignalBirthday,
  SignalEvent,
  SignalLesson,
  SignalMeal,
  SignalSchoolBreak,
  SignalSource,
  SignalTodo,
  Signals,
} from "./types";

/**
 * Gathering the signals the rules read (plan §Phase 3).
 *
 * This is the only part of the Heute-Motor that touches the database. The
 * evaluator is a pure function precisely so that this boundary exists: all the
 * I/O, and all the ways the schema is awkward, live here — and a rule stays a
 * small readable statement about a family's day.
 *
 * Server-side, with the admin client, filtered by family_id explicitly. The
 * browser never runs this: an evaluator the client could run is one a child
 * could make say anything.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CollectOptions {
  /** Injected so a caller can ask "what would the board say on Tuesday?". */
  now?: Date;
  timeZone?: string;
}

/**
 * Everything the rules are allowed to see, for one family.
 *
 * Each source is fetched independently and degrades to empty on failure. A
 * family whose calendar sync is broken should still be told to pack the sports
 * kit — one dead signal must not silence the whole board. Which ones failed is
 * in `unread`, so the runner does not take their emptiness for an answer.
 *
 * The family's time zone is the exception: every rule depends on what day and
 * hour it is, so an unreadable one throws and the board stays as it is.
 */
export async function collectSignals(
  familyId: string,
  options: CollectOptions = {}
): Promise<Signals> {
  const now = options.now ?? new Date();
  const timeZone = options.timeZone ?? (await readFamilyTimeZone(familyId));

  const unread: SignalSource[] = [];
  const orElse = async <T>(source: SignalSource, read: Promise<T>, empty: T): Promise<T> => {
    try {
      return await read;
    } catch (err) {
      unread.push(source);
      console.error(`[attention] Could not read ${source} for family ${familyId}: ${errorText(err)}`);
      return empty;
    }
  };

  const [events, todos, lessons, schoolBreaks, meals, birthdays, shoppingItemCount, weather, home, holidayRegion, vehicles] = await Promise.all([
    orElse("events", fetchEvents(familyId, now), [] as SignalEvent[]),
    orElse("todos", fetchTodos(familyId, timeZone), [] as SignalTodo[]),
    orElse("lessons", fetchLessons(familyId, now, timeZone), [] as SignalLesson[]),
    // Degrades to "term time" on failure, which is the safe direction: a
    // missed reminder is worse than one during the holidays.
    fetchSchoolBreaks(familyId, now, timeZone).catch(() => [] as SignalSchoolBreak[]),
    orElse("meals", fetchMeals(familyId, now), [] as SignalMeal[]),
    orElse("birthdays", fetchBirthdays(familyId, now, timeZone), [] as SignalBirthday[]),
    orElse("shoppingItemCount", fetchShoppingCount(familyId), 0),
    // Both already swallow their own failures; the catch is belt-and-braces
    // so a change in there can never take the whole board down.
    fetchWeather(familyId).catch(() => undefined),
    fetchHome(familyId).catch(() => undefined),
    orElse<Signals["holidayRegion"]>("holidayRegion", familyHolidayRegion(familyId), undefined),
    fetchVehicles(familyId).catch(() => undefined),
  ]);

  // weather, home and vehicles stay optional: a household with none of them
  // configured loses nothing, because the rules that read them (umbrella,
  // lock-up, plug-in reminder) degrade to silence.
  return { now, timeZone, events, todos, lessons, schoolBreaks, meals, birthdays, shoppingItemCount, weather, home, holidayRegion, vehicles, unread };
}

/**
 * Events reach a family through their calendar, not directly.
 *
 * `events` carries no family_id — it has calendar_id, and calendars carry the
 * family. Filtering on the join is the only correct way, and getting it wrong
 * would mean showing one household another's appointments.
 */
async function fetchEvents(familyId: string, now: Date): Promise<SignalEvent[]> {
  const db = createAdminClient();

  const { data: calendars, error: calendarsError } = await db
    .from("calendars")
    .select("id")
    .eq("family_id", familyId)
    // Not an unticked Google calendar (lib/google-calendar-reconcile.ts).
    .or(VISIBLE_CALENDARS);
  if (calendarsError) throw calendarsError;
  const calendarIds = (calendars ?? []).map((c: { id: string }) => c.id);
  if (calendarIds.length === 0) return [];

  // A little behind, so an appointment that started ten minutes ago is still
  // visible, and two days ahead, which is as far as any shipped rule looks.
  const from = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
  const to = new Date(now.getTime() + 2 * DAY_MS).toISOString();

  const { data, error } = await db
    .from("events")
    .select("id, title, start_at, end_at, all_day, location, person_id")
    .in("calendar_id", calendarIds)
    .gte("start_at", from)
    .lte("start_at", to)
    .order("start_at", { ascending: true });
  if (error) throw error;

  const people = await peopleNames(familyId);

  return (data ?? []).map(
    (row: Record<string, unknown>): SignalEvent => ({
      id: String(row.id),
      title: String(row.title ?? ""),
      startAt: new Date(String(row.start_at)),
      endAt: new Date(String(row.end_at)),
      allDay: Boolean(row.all_day),
      location: (row.location as string) ?? null,
      personId: (row.person_id as string) ?? null,
      personName: row.person_id ? people.get(String(row.person_id)) ?? null : null,
    })
  );
}

/** The last second of a calendar date (`YYYY-MM-DD`) in `timeZone`. */
function endOfDay(day: string, timeZone: string): Date {
  return zonedWallTimeToUtc(Date.parse(`${day}T00:00:00Z`) / DAY_MS, DAY_MS - 1000, timeZone);
}

async function fetchTodos(familyId: string, timeZone: string): Promise<SignalTodo[]> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("todos")
    .select("id, title, due_date, completed, person_id")
    .eq("family_id", familyId)
    .is("deleted_at", null)
    .eq("completed", false);
  if (error) throw error;

  const people = await peopleNames(familyId);

  return (data ?? []).map(
    (row: Record<string, unknown>): SignalTodo => ({
      id: String(row.id),
      title: String(row.title ?? ""),
      // A date-only column. Treated as end-of-day, because a task due "today"
      // is not overdue at one minute past midnight — it is overdue tomorrow,
      // on the family's clock.
      dueDate: row.due_date ? endOfDay(String(row.due_date), timeZone) : null,
      completed: Boolean(row.completed),
      personId: (row.person_id as string) ?? null,
      personName: row.person_id ? people.get(String(row.person_id)) ?? null : null,
    })
  );
}

/**
 * School holiday periods around now, through the same reader the Integration
 * API's timetable and the family summary use (lib/school-days.ts), so the
 * board and an assistant agree about whether there is school — and, with
 * fetchLessons below reading the same children, about who has it.
 *
 * A window either side of today: enough for "is tomorrow a school day" and
 * for the morning branch looking back at today, without loading a decade of
 * history on every evaluation.
 */
async function fetchSchoolBreaks(
  familyId: string,
  now: Date,
  timeZone: string
): Promise<SignalSchoolBreak[]> {
  const from = localDayString(new Date(now.getTime() - 7 * DAY_MS), timeZone);
  const to = localDayString(new Date(now.getTime() + 30 * DAY_MS), timeZone);
  return fetchSchoolBreaksBetween(familyId, from, to, timeZone);
}

/**
 * Today's and tomorrow's lessons, flattened: the two days a rule asks about.
 *
 * Read for the dates and not for the weekdays, so that A and B weeks and a
 * lesson cancelled or replaced on just that day are already in them
 * (lessonsOnDays, lib/school-days.ts). A cancelled lesson is not a lesson:
 * nothing to pack for it, and no "school tomorrow" for a child who has none
 * left.
 *
 * The pack list is not stored against a lesson at all. It is a per-family
 * setting mapping a subject *substring* to a list of things, which is how the
 * schedule page already does it: "Sport" matches "Sport" and "Sportförderung"
 * alike. Reimplementing the match differently here would mean the board and
 * the timetable page disagreed about whether to bring a sports kit.
 */
async function fetchLessons(familyId: string, now: Date, timeZone: string): Promise<SignalLesson[]> {
  const today = localDayString(now, timeZone);
  // The same children GET /schedule and the summary's school_tomorrow list:
  // a child of this family, not in the recycle bin, with lessons. A binned
  // child keeps their schedules rows (the soft delete leaves them for a
  // restore), so reading the rows directly put "School tomorrow: Lotte" on
  // the board for someone the rest of Tiedenwerk no longer shows.
  const [days, packItems] = await Promise.all([
    lessonsOnDays(familyId, [today, addDays(today, 1)]),
    fetchPackItems(familyId),
  ]);

  const lessons: SignalLesson[] = [];
  for (const [day, { children }] of days) {
    for (const child of children) {
      for (const slot of child.slots) {
        lessons.push({
          personId: child.person_id,
          personName: child.name,
          dayOfWeek: dayOfWeekOf(day),
          period: slot.period ?? 0,
          subject: slot.subject,
          packList: packItemsForSubject(slot.subject, packItems),
        });
      }
    }
  }
  return lessons;
}

async function fetchPackItems(familyId: string): Promise<PackItemConfig[]> {
  try {
    const db = createAdminClient();
    const { data } = await db
      .from("settings")
      .select("value")
      .eq("family_id", familyId)
      .eq("key", PACK_ITEMS_SETTING_KEY)
      .maybeSingle();
    const value = data?.value;
    // The settings page writes this list in PackItemConfig's shape; it is
    // read back as written, unvalidated, as it always was.
    return Array.isArray(value) && value.length > 0 ? (value as unknown as PackItemConfig[]) : DEFAULT_PACK_ITEMS;
  } catch {
    return DEFAULT_PACK_ITEMS;
  }
}

async function fetchMeals(familyId: string, now: Date): Promise<SignalMeal[]> {
  const db = createAdminClient();

  const { data: plans, error: plansError } = await db
    .from("meal_plans")
    .select("id")
    .eq("family_id", familyId);
  if (plansError) throw plansError;
  const planIds = (plans ?? []).map((p: { id: string }) => p.id);
  if (planIds.length === 0) return [];

  const from = new Date(now.getTime() - DAY_MS).toISOString().slice(0, 10);
  const to = new Date(now.getTime() + 3 * DAY_MS).toISOString().slice(0, 10);

  const { data, error } = await db
    .from("meal_plan_entries")
    .select("date, meal_type, note, recipe_id, recipes(title)")
    .in("meal_plan_id", planIds)
    .is("deleted_at", null)
    .gte("date", from)
    .lte("date", to);
  if (error) throw error;

  return (data ?? []).map((row: Record<string, any>): SignalMeal => ({
    date: new Date(`${String(row.date)}T12:00:00`),
    mealType: String(row.meal_type ?? ""),
    // A planned meal is either a recipe or a free-text note; either counts as
    // "something is planned", which is the only question a rule asks.
    title: row.recipes?.title ?? row.note ?? null,
  }));
}

async function fetchBirthdays(
  familyId: string,
  now: Date,
  timeZone: string
): Promise<SignalBirthday[]> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("birthdays")
    .select("id, name, date")
    .eq("family_id", familyId)
    .is("deleted_at", null);
  if (error) throw error;

  const todayKey = localDayString(now, timeZone);

  return (data ?? []).map((row: Record<string, unknown>): SignalBirthday =>
    birthdaySignal({ id: String(row.id), name: String(row.name ?? ""), date: String(row.date) }, todayKey),
  );
}

/**
 * A stored birthday as the attention rules see it, on the family's day
 * (`YYYY-MM-DD`): when it next falls, and in how many days. The day comes
 * from lib/birthday.ts's one rule (29 February on 1 March in other years),
 * the same as the page, the reminders and the Integration API. This had a
 * rule of its own (`setFullYear`), which from 2 March 2027 put a 29 February
 * birthday on 1 March 2028 although 2028 has a 29 February.
 */
export function birthdaySignal(row: { id: string; name: string; date: string }, todayKey: string): SignalBirthday {
  const born = calendarDayOf(row.date);
  const { date, daysUntil } = nextBirthdayOn(born.m, born.d, calendarDayOf(todayKey));
  return {
    id: row.id,
    name: row.name,
    // Midday, so a conversion to another zone cannot move it to another day.
    date: new Date(`${calendarDayKey(date)}T12:00:00`),
    daysUntil,
  };
}

async function fetchShoppingCount(familyId: string): Promise<number> {
  const db = createAdminClient();
  const { count, error } = await db
    .from("shopping_items")
    .select("id", { head: true, count: "exact" })
    .eq("family_id", familyId)
    .eq("checked", false);
  if (error) throw error;
  return count ?? 0;
}

const peopleCache = new Map<string, Map<string, string>>();

async function peopleNames(familyId: string): Promise<Map<string, string>> {
  // Per-invocation memo: several fetchers want the same names, and asking six
  // times for a table that changes about once a year is wasteful. Cleared by
  // the caller between evaluations.
  const cached = peopleCache.get(familyId);
  if (cached) return cached;

  const db = createAdminClient();
  const { data } = await db
    .from("people")
    .select("id, name")
    .eq("family_id", familyId);

  const names = new Map<string, string>(
    (data ?? []).map((p: { id: string; name: string }) => [String(p.id), String(p.name)])
  );
  peopleCache.set(familyId, names);
  return names;
}

/** Drop the memo. Called between evaluations so a renamed person is picked up. */
export function resetSignalCaches(): void {
  peopleCache.clear();
}
