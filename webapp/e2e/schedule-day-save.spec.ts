import { expect, test } from "@playwright/test";
import { mergeScheduleDays, saveScheduleDay } from "../src/lib/schedule-day";

/**
 * Saving one lesson (lib/schedule-day.ts): a day is one row. A failed read
 * used to pass for an empty day, and the save added a second row holding only
 * the lesson just typed.
 */

type Row = { id: string; time_slots: unknown[]; time_slots_b?: unknown[] | null };
type Answer = { data: unknown; error: unknown };

/** The three calls saveScheduleDay makes, on one day's rows. */
function fakeDb(options: { rows?: Row[]; read?: () => Answer | undefined; beforeInsert?: (rows: Row[]) => void } = {}) {
  const rows = options.rows ?? [];
  const from = () => {
    let write: { kind: "insert" | "update"; values: Omit<Row, "id"> } | null = null;
    const query: Record<string, unknown> = {};
    for (const step of ["select", "eq"]) query[step] = () => query;
    for (const kind of ["insert", "update"] as const) {
      query[kind] = ({ time_slots, time_slots_b }: Omit<Row, "id">) => {
        write = { kind, values: { time_slots, ...(time_slots_b === undefined ? {} : { time_slots_b }) } };
        return query;
      };
    }
    const run = async (): Promise<Answer> => {
      if (!write) return options.read?.() ?? { data: rows[0] ?? null, error: null };
      if (write.kind === "insert") {
        options.beforeInsert?.(rows);
        if (rows.length > 0) return { data: null, error: { code: "23505" } };
        rows.push({ id: "new", ...write.values });
      } else Object.assign(rows[0], write.values);
      return { data: rows[0], error: null };
    };
    query.maybeSingle = run;
    query.single = run;
    return query;
  };
  return { rows, db: { from } as unknown as Parameters<typeof saveScheduleDay>[0] };
}

const lesson = (period: number, subject: string) => ({ period, start: "08:00", end: "08:45", subject });
const add = (l: unknown) => ({ person_id: "p", day_of_week: 1, change: (current: unknown[]) => [...current, l] });

test("a failed read stops the save and writes nothing", async () => {
  const { rows, db } = fakeDb({ read: () => ({ data: null, error: { message: "timeout" } }) });
  await expect(saveScheduleDay(db, "f", add(lesson(1, "Deutsch")))).rejects.toMatchObject({ message: "timeout" });
  expect(rows).toEqual([]);
});

test("an empty day gets its row, a day with lessons keeps them", async () => {
  const { rows, db } = fakeDb();
  await saveScheduleDay(db, "f", add(lesson(1, "Deutsch")));
  await saveScheduleDay(db, "f", add(lesson(2, "Sport")));
  expect(rows).toEqual([{ id: "new", time_slots: [lesson(1, "Deutsch"), lesson(2, "Sport")] }]);
});

test("two screens making the day's first lesson at once: both lessons, one row", async () => {
  const { rows, db } = fakeDb({
    beforeInsert: (stored) => {
      if (stored.length === 0) stored.push({ id: "other", time_slots: [lesson(1, "Deutsch")] });
    },
  });
  await saveScheduleDay(db, "f", add(lesson(2, "Sport")));
  expect(rows).toEqual([{ id: "other", time_slots: [lesson(1, "Deutsch"), lesson(2, "Sport")] }]);
});

test("a backup with a doubled day is joined to one row, the newest lesson of a period first", () => {
  const row = (id: string, day: number, created_at: string, slots: unknown[]) => ({ id, person_id: "p", day_of_week: day, created_at, time_slots: slots });
  const merged = mergeScheduleDays([
    row("new", 1, "2026-12-02T00:00:00Z", [lesson(2, "Musik")]),
    row("old", 1, "2026-12-01T00:00:00Z", [lesson(1, "Deutsch"), lesson(2, "Sport"), lesson(3, "Mathe")]),
    row("tue", 2, "2026-12-01T00:00:00Z", [lesson(1, "Kunst")]),
  ]);
  expect(merged.map((r) => [r.day_of_week, (r.time_slots as { subject: string }[]).map((s) => s.subject)])).toEqual([
    [1, ["Deutsch", "Musik", "Mathe"]],
    [2, ["Kunst"]],
  ]);
});

test("with A and B weeks a save changes the week asked for, and the other keeps its lessons", async () => {
  const german = lesson(1, "Deutsch");
  const { rows, db } = fakeDb({ rows: [{ id: "a", time_slots: [german], time_slots_b: null }] });
  // The B week was never entered, so it was the A week's: a change to A must not take it along.
  await saveScheduleDay(db, "f", { ...add(lesson(2, "Sport")), week: "A" });
  expect(rows).toEqual([{ id: "a", time_slots: [german, lesson(2, "Sport")], time_slots_b: [german] }]);
  await saveScheduleDay(db, "f", { ...add(lesson(3, "Kunst")), week: "B" });
  expect(rows).toEqual([{ id: "a", time_slots: [german, lesson(2, "Sport")], time_slots_b: [german, lesson(3, "Kunst")] }]);
});

test("a day's first lesson in a B week is not in the A week", async () => {
  const { rows, db } = fakeDb();
  await saveScheduleDay(db, "f", { ...add(lesson(1, "Deutsch")), week: "B" });
  expect(rows).toEqual([{ id: "new", time_slots: [], time_slots_b: [lesson(1, "Deutsch")] }]);
});

test("a child with one timetable: a save does not touch the B week", async () => {
  const { rows, db } = fakeDb({ rows: [{ id: "a", time_slots: [], time_slots_b: [lesson(1, "Kunst")] }] });
  await saveScheduleDay(db, "f", { ...add(lesson(1, "Deutsch")), week: null });
  expect(rows).toEqual([{ id: "a", time_slots: [lesson(1, "Deutsch")], time_slots_b: [lesson(1, "Kunst")] }]);
});
