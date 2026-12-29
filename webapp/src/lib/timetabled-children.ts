/**
 * Which children the dashboard gives their own Stundenplan card to.
 *
 * Only children who actually have lessons. A schedule row is not enough:
 * `useUpsertSchedule` updates rows and never deletes them, so clearing the
 * last lesson from a day leaves `time_slots: []` behind — a child whose
 * timetable was removed would otherwise keep a "Kein Unterricht heute" tile
 * on the wall forever, and so would every pre-schooler in the family.
 */

interface PersonLike {
  id: string;
  is_child?: boolean | null;
  /** Set: the child has A and B weeks, and lessons in either count. */
  schedule_week_a?: string | null;
}

interface ScheduleLike {
  person_id?: string | null;
  time_slots?: unknown;
  time_slots_b?: unknown;
}

const filled = (slots: unknown) => Array.isArray(slots) && slots.length > 0;

export function timetabledChildren<P extends PersonLike>(
  people: P[] | undefined | null,
  schedules: ScheduleLike[] | undefined | null,
): P[] {
  if (!people || !schedules) return [];

  const withLessons = (p: P) =>
    schedules.some((s) => s.person_id === p.id && (filled(s.time_slots) || (!!p.schedule_week_a && filled(s.time_slots_b))));

  // People order, not schedule order: the cards should line up with the
  // family list the rest of the dashboard shows.
  return people.filter((p) => p.is_child && withLessons(p));
}
