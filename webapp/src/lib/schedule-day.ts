import type { createClient } from "@/lib/db/client";
import { asJson } from "@/lib/db/json";
import type { SchoolWeek } from "@/lib/timetable-day";

type ScheduleDb = Pick<ReturnType<typeof createClient>, "from">;

export interface ScheduleDayChange {
  person_id: string;
  day_of_week: number;
  /** The week it is for, for a child with A and B weeks (migration 155); null: they have one timetable. */
  week?: SchoolWeek | null;
  change: (current: unknown[]) => unknown[];
}

/** PostgreSQL's unique_violation. */
const TAKEN = "23505";

/**
 * Change one child's weekday, which is one row (migration
 * 132_schedule_one_row_per_day.sql).
 *
 * A read that fails stops the save. It used to pass for "nothing stored yet",
 * and the insert that followed left the day with two rows. When another
 * screen makes the day's first row in between, the insert is refused and the
 * change is made to that row.
 *
 * With A and B weeks only the week asked for changes. A B week that was never
 * entered is the A week's (NULL); the first change to either of the two
 * writes it down as it was, so that the other keeps its lessons.
 */
export async function saveScheduleDay(
  db: ScheduleDb,
  familyId: string,
  { person_id, day_of_week, week = null, change }: ScheduleDayChange,
) {
  for (let attempt = 0; ; attempt++) {
    const { data: existing, error: readError } = await db
      .from("schedules")
      .select("id, time_slots, time_slots_b")
      .eq("family_id", familyId)
      .eq("person_id", person_id)
      .eq("day_of_week", day_of_week)
      .maybeSingle();
    if (readError) throw readError;
    const a = Array.isArray(existing?.time_slots) ? existing.time_slots : [];
    const b = Array.isArray(existing?.time_slots_b) ? existing.time_slots_b : a;
    const slots = {
      time_slots: asJson(week === "B" ? a : change(a)),
      ...(week ? { time_slots_b: asJson(week === "B" ? change(b) : b) } : {}),
    };

    const { data, error } = existing
      ? await db.from("schedules").update(slots).eq("id", existing.id).select().single()
      : await db.from("schedules").insert({ family_id: familyId, person_id, day_of_week, ...slots }).select().single();
    if (!error) return data;
    if (existing || error.code !== TAKEN || attempt > 0) throw error;
  }
}

/**
 * A backup's `schedules` rows, one per child and weekday. A backup from before
 * migration 132 can hold several for a day; they are joined as the migration
 * joins them: every lesson kept, and for a period in more than one row the
 * newest row's.
 */
export function mergeScheduleDays(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  const days = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) {
    const key = `${row.person_id}|${row.day_of_week}`;
    days.set(key, [...(days.get(key) ?? []), row]);
  }
  return [...days.values()].map((same) => {
    if (same.length === 1) return same[0];
    const created = (row: Record<string, unknown>) => Date.parse(String(row.created_at)) || 0;
    const lessons = new Map<string, unknown>();
    for (const row of [...same].sort((a, b) => created(a) - created(b))) {
      for (const slot of Array.isArray(row.time_slots) ? row.time_slots : []) {
        lessons.set(String(slot?.period ?? JSON.stringify(slot)), slot);
      }
    }
    const period = (slot: unknown) => Number((slot as { period?: unknown } | null)?.period ?? Infinity);
    return { ...same[0], time_slots: [...lessons.values()].sort((a, b) => period(a) - period(b) || 0) };
  });
}
