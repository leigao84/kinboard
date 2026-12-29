import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { SKIP_WITHOUT_DATABASE, acquireWholeDatabase, dbContainer, releaseWholeDatabase } from "./whole-database";

/**
 * A and B weeks and one-day changes to the timetable in the database
 * (migrations 155 to 157, #911):
 *
 *   - the migrations leave every timetable there is as it is, also when they
 *     run twice, and the release before them still reads and writes it;
 *   - a change belongs to the family and to a child of it who is not in the
 *     recycle bin, and there is one per lesson and day;
 *   - bell times and a renamed subject move the B week and the changes too;
 *   - a change goes 90 days after its day, with the nightly clean-up.
 *
 * Every test is one transaction that is rolled back. The browser's part runs
 * as `authenticated` with a family claim.
 */

test.skip(SKIP_WITHOUT_DATABASE, "no database container reachable, and no FAMILY_CODE promising a stack");
test.beforeEach(acquireWholeDatabase);
test.afterEach(releaseWholeDatabase);

const DIR = join(process.cwd(), "docker", "migrations");
const MIGRATIONS = readdirSync(DIR).filter((f) => /^15[567]_schedule_/.test(f)).sort().map((f) => readFileSync(join(DIR, f), "utf8")).join("\n");

/** The lines of `out:` that `sql` selects. */
function psql(sql: string): string[] {
  const out = execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    { input: `BEGIN;\nSET LOCAL client_min_messages = error;\n${sql}\nROLLBACK;\n`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
  );
  return out.split("\n").filter((l) => l.startsWith("out:")).map((l) => l.slice(4));
}

const id = (n: number) => `c1a0de00-0155-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const [OURS, THEIRS, MIRA, JONAS, KIM] = [id(1), id(2), id(11), id(12), id(21)];
const slots = (a: string, b: string) =>
  JSON.stringify([
    { period: 1, start: "08:00", end: "08:45", subject: a },
    { period: 2, start: "08:50", end: "09:35", subject: b, room: "A12" },
  ]);
const families = `
  INSERT INTO families (id, name, join_code) VALUES ('${OURS}', 'claude-ab-ours', 'CLAUDEAB1'), ('${THEIRS}', 'claude-ab-theirs', 'CLAUDEAB2');
  INSERT INTO people (id, family_id, name, is_child) VALUES
    ('${MIRA}', '${OURS}', 'claude-Mira', true), ('${JONAS}', '${OURS}', 'claude-Jonas', true), ('${KIM}', '${THEIRS}', 'claude-Kim', true);
  INSERT INTO settings (family_id, key, value) VALUES ('${OURS}', 'timezone', '"UTC"');
  INSERT INTO schedules (family_id, person_id, day_of_week, time_slots) VALUES
    ('${OURS}', '${MIRA}', 2, '${slots("Erdkunde", "Sport")}'), ('${OURS}', '${JONAS}', 2, '${slots("Erdkunde", "Musik")}');`;
const change = (person: string, day: string, period: number, more: Record<string, string | boolean | null>, family = OURS) => {
  const row = { start_time: "08:50", end_time: "09:35", ...more };
  const value = (v: string | boolean | null) => (v === null ? "NULL" : typeof v === "boolean" ? String(v) : `'${v}'`);
  return `INSERT INTO schedule_changes (family_id, person_id, day, period, ${Object.keys(row).join(", ")})
    VALUES ('${family}', '${person}', ${day}, ${period}, ${Object.values(row).map(value).join(", ")});`;
};
const as = (family: string) => `SET LOCAL ROLE authenticated;
  SELECT set_config('request.jwt.claims', '${JSON.stringify({ role: "authenticated", family_id: family })}', true);`;
/** Runs `sql` and says whether the database took it. */
const attempt = (label: string, sql: string) => `
  DO $try$ BEGIN ${sql} PERFORM set_config('t.r', '${label} taken', true);
  EXCEPTION WHEN OTHERS THEN PERFORM set_config('t.r', '${label} ' || SQLSTATE, true); END $try$;
  SELECT 'out:' || current_setting('t.r');`;
const lessons = (column: string, person: string, label: string) =>
  `SELECT 'out:${label} ' || coalesce((SELECT string_agg((s ->> 'start') || ' ' || (s ->> 'subject'), ', ' ORDER BY (s ->> 'period')::int)
     FROM schedules sc, jsonb_array_elements(sc.${column}) s WHERE sc.person_id = '${person}'), 'null');`;

test("the timetables there are stay as they are, however often the migrations run", () => {
  const rows = `SELECT 'out:' || md5(string_agg(id || day_of_week::text || time_slots::text, '|' ORDER BY id)) FROM schedules;`;
  const [before, after, ...rest] = psql(`${families}
    ${rows} ${MIGRATIONS} ${MIGRATIONS} ${rows}
    SELECT 'out:' || count(*) FROM schedules WHERE family_id = '${OURS}' AND time_slots_b IS NOT NULL;
    SELECT 'out:' || count(*) FROM people WHERE family_id = '${OURS}' AND schedule_week_a IS NOT NULL;`);
  expect(after).toBe(before);
  expect(rest).toEqual(["0", "0"]);
});

test("the release before reads one row a day and keeps the B week when it saves", () => {
  expect(psql(`${families}
    UPDATE schedules SET time_slots_b = '${slots("Kunst", "Kunst")}' WHERE person_id = '${MIRA}';
    ${as(OURS)}
    SELECT 'out:' || count(*) FROM schedules WHERE person_id = '${MIRA}' AND day_of_week = 2;
    UPDATE schedules SET time_slots = '${slots("Deutsch", "Sport")}' WHERE person_id = '${MIRA}' AND day_of_week = 2;
    INSERT INTO schedules (family_id, person_id, day_of_week, time_slots) VALUES ('${OURS}', '${MIRA}', 3, '[]');
    ${lessons("time_slots", MIRA, "A")} ${lessons("time_slots_b", MIRA, "B")}`)).toEqual([
    "1", "A 08:00 Deutsch, 08:50 Sport", "B 08:00 Kunst, 08:50 Kunst",
  ]);
});

test("a change is the family's, for a child of its own who is there, once per lesson and day", () => {
  const today = "current_date";
  expect(psql(`${families}
    ${change(KIM, today, 1, { cancelled: true }, THEIRS)}
    ${as(OURS)}
    SELECT 'out:theirs ' || count(*) FROM schedule_changes WHERE family_id = '${THEIRS}';
    ${attempt("own", change(MIRA, today, 2, { cancelled: true }))}
    ${attempt("twice", change(MIRA, today, 2, { subject: "Kunst" }))}
    ${attempt("says nothing", change(MIRA, today, 3, {}))}
    ${attempt("another family", change(KIM, today, 2, { cancelled: true }, THEIRS))}
    ${attempt("a child of another family", change(KIM, today, 2, { cancelled: true }))}
    RESET ROLE;
    UPDATE people SET deleted_at = now() WHERE id = '${MIRA}';
    ${as(OURS)}
    SELECT 'out:binned ' || count(*) FROM schedule_changes;
    ${attempt("for a binned child", change(MIRA, today, 4, { cancelled: true }))}`)).toEqual([
    "theirs 0", "own taken", "twice 23505", "says nothing 23514", "another family 42501", "a child of another family 42501",
    "binned 0", "for a binned child 42501",
  ]);
});

test("a request without a family token has no way in", () => {
  expect(psql("SELECT 'out:' || p || ' ' || has_table_privilege('anon', 'public.schedule_changes', p) FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p;"))
    .toEqual(["SELECT false", "INSERT false", "UPDATE false", "DELETE false"]);
});

test("new bell times move the B week and the one-day changes of whoever follows them", () => {
  const bells = (start: string, end: string) => JSON.stringify([{ num: 2, start, end }]);
  const at = (person: string, label: string) => `SELECT 'out:${label} ' || start_time || '-' || end_time FROM schedule_changes WHERE person_id = '${person}';`;
  expect(psql(`${families}
    UPDATE schedules SET time_slots_b = time_slots;
    ${change(MIRA, "current_date", 2, { subject: "Kunst" })} ${change(JONAS, "current_date", 2, { subject: "Kunst" })}
    ${as(OURS)}
    UPDATE people SET schedule_periods = '${bells("09:00", "09:45")}' WHERE id = '${MIRA}';
    ${lessons("time_slots_b", MIRA, "Mira B")} ${at(MIRA, "Mira")} ${at(JONAS, "Jonas")}
    RESET ROLE; SET LOCAL ROLE service_role;
    INSERT INTO settings (family_id, key, value) VALUES ('${OURS}', 'schedule_periods', '${bells("10:00", "10:45")}');
    ${lessons("time_slots_b", JONAS, "Jonas B")} ${at(MIRA, "Mira")} ${at(JONAS, "Jonas")}`)).toEqual([
    "Mira B 08:00 Erdkunde, 09:00 Sport", "Mira 09:00-09:45", "Jonas 08:50-09:35",
    "Jonas B 08:00 Erdkunde, 10:00 Musik", "Mira 09:00-09:45", "Jonas 10:00-10:45",
  ]);
});

test("a renamed subject is renamed in the B week and in the changes", () => {
  expect(psql(`${families}
    INSERT INTO subjects (family_id, name) VALUES ('${OURS}', 'Erdkunde');
    UPDATE schedules SET time_slots_b = time_slots WHERE person_id = '${MIRA}';
    ${change(MIRA, "current_date", 2, { subject: "Erdkunde" })}
    ${change(KIM, "current_date", 2, { subject: "Erdkunde" }, THEIRS)}
    ${as(OURS)}
    UPDATE subjects SET name = 'Geographie' WHERE name = 'Erdkunde';
    RESET ROLE;
    ${lessons("time_slots", MIRA, "A")} ${lessons("time_slots_b", MIRA, "B")} ${lessons("time_slots_b", JONAS, "Jonas B")}
    SELECT 'out:' || subject FROM schedule_changes WHERE family_id IN ('${OURS}', '${THEIRS}') ORDER BY family_id;`)).toEqual([
    "A 08:00 Geographie, 08:50 Sport", "B 08:00 Geographie, 08:50 Sport", "Jonas B null", "Geographie", "Erdkunde",
  ]);
});

test("a change goes 90 days after its day; the timetable stays", () => {
  expect(psql(`${families}
    ${change(MIRA, "current_date - 91", 2, { note: "91 days ago", cancelled: true })}
    ${change(MIRA, "current_date - 89", 2, { note: "89 days ago", cancelled: true })}
    ${change(MIRA, "current_date + 5", 2, { note: "next week", cancelled: true })}
    DO $$ BEGIN PERFORM purge_family_history(); END $$;
    SELECT 'out:' || note FROM schedule_changes WHERE family_id = '${OURS}' ORDER BY day;
    ${lessons("time_slots", MIRA, "A")}`)).toEqual(["89 days ago", "next week", "A 08:00 Erdkunde, 08:50 Sport"]);
});

test("a child's changes go with the child", () => {
  expect(psql(`${families}
    ${change(MIRA, "current_date", 2, { cancelled: true })} ${change(JONAS, "current_date", 2, { cancelled: true })}
    SELECT set_config('kinboard.hard_delete', 'on', true);
    DELETE FROM people WHERE id = '${MIRA}';
    SELECT 'out:' || person_id FROM schedule_changes WHERE family_id = '${OURS}';`)).toEqual([JONAS]);
});
