import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { acquireWholeDatabase, dbContainer, releaseWholeDatabase } from "./whole-database";

/**
 * The nightly clean-ups of the task log and the recycle bin
 * (migrations/145_purge_one_family_at_a_time.sql): a retention no family can
 * have chosen in the app, as an edited backup file can bring, stops the
 * clean-up for nobody, and what the app offers still holds.
 *
 * Both run over every family, so each test is one transaction that is rolled
 * back. Needs a running stack: FAMILY_CODE says there is one (e2e.yml sets it).
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");

const MIGRATION = readFileSync(join(process.cwd(), "docker", "migrations", "145_purge_one_family_at_a_time.sql"), "utf8");
const id = (n: number) => `c1a0de00-0145-4000-8000-0000000000${String(n).padStart(2, "0")}`;

test.beforeEach(acquireWholeDatabase);
test.afterEach(releaseWholeDatabase);

/** Families with these retentions (JSON; null: no setting), each with a row 1, 40 and 100 days old. What is left, as ages. */
function purge(kind: "task_log" | "recycle_bin", retentions: (string | null)[], extra = ""): string[] {
  const seed = retentions.map((value, i) => `
    INSERT INTO families (id, name, join_code, setup_completed) VALUES ('${id(i)}', 'claude-purge-${i}', 'CLAUDEPU${i}', true);
    DELETE FROM settings WHERE family_id = '${id(i)}' AND key = '${kind}';
    ${value === null ? "" : `INSERT INTO settings (family_id, key, value) VALUES ('${id(i)}', '${kind}', '${value}');`}
    ${kind === "task_log"
      ? `INSERT INTO todo_events (family_id, kind, at) SELECT '${id(i)}', 'created', now() - make_interval(days => d) FROM unnest(ARRAY[1, 40, 100]) d;`
      : `INSERT INTO notes (family_id, content, deleted_at) SELECT '${id(i)}', 'claude', now() - make_interval(days => d) FROM unnest(ARRAY[1, 40, 100]) d;`}`);
  const [table, column, fn] = kind === "task_log" ? ["todo_events", "at", "purge_todo_events"] : ["notes", "deleted_at", "purge_expired"];
  const out = execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    {
      input: `BEGIN; ${MIGRATION} ${MIGRATION} ${seed.join("\n")} ${extra}
        SET LOCAL client_min_messages = error;
        DO $$ BEGIN PERFORM ${fn}(); END $$;
        ${retentions.map((_, i) => `SELECT 'left:' || coalesce(string_agg(extract(day FROM now() - ${column})::int::text, ',' ORDER BY ${column} DESC), '') FROM ${table} WHERE family_id = '${id(i)}';`).join("\n")}
        ROLLBACK;`,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  return out.split("\n").filter((l) => l.startsWith("left:")).map((l) => l.slice(5));
}

const ALL = "1,40,100";
const days = (n: string) => `{"retentionDays": ${n}}`;

test("the task log: a huge number keeps everything, and every other family is still cleaned up", () => {
  expect(purge("task_log", [days("1e12"), days("30"), null, days("0"), days("-1e300"), days('"abc"'), '"x"', days("365")]))
    .toEqual([ALL, "1", "1,40", ALL, ALL, "1,40", "1,40", ALL]);
});

test("the recycle bin: the same, and a value that is no number is the default of 30 days", () => {
  expect(purge("recycle_bin", [days("1e12"), days("90"), null, days("0"), days('"abc"'), days("30.5"), days('"90"'), '"x"']))
    .toEqual([ALL, "1,40", "1", ALL, "1", "1", "1,40", "1"]);
});

for (const [kind, table] of [["task_log", "todo_events"], ["recycle_bin", "notes"]] as const) {
  test(`${table}: rows of one family that cannot be deleted leave the others' clean-up alone`, () => {
    const stuck = `CREATE FUNCTION pg_temp.claude_stuck() RETURNS trigger LANGUAGE plpgsql AS $f$
        BEGIN IF OLD.family_id = '${id(0)}' THEN RAISE EXCEPTION 'stuck'; END IF; RETURN OLD; END $f$;
      CREATE TRIGGER aa_claude_stuck BEFORE DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION pg_temp.claude_stuck();`;
    expect(purge(kind, [days("30"), days("30")], stuck)).toEqual([ALL, "1"]);
  });
}
