import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { acquireWholeDatabase, dbContainer, releaseWholeDatabase } from "./whole-database";

/**
 * The nightly clean-up of what a family is done with
 * (migrations/154_family_history_retention.sql): read messages after 90 days,
 * finished timers after 7, decided assistant requests after a year, the task
 * days with the task log. What is unread, running, waiting or open stays,
 * however old.
 *
 * It runs over every family, so each test is one transaction that is rolled
 * back. Needs a running stack: FAMILY_CODE says there is one (e2e.yml sets it).
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");

const MIGRATION = readFileSync(join(process.cwd(), "docker", "migrations", "154_family_history_retention.sql"), "utf8");
const id = (n: number) => `c1a0de00-0154-4000-8000-0000000000${String(n).padStart(2, "0")}`;

test.beforeEach(acquireWholeDatabase);
test.afterEach(releaseWholeDatabase);

/** The lines of `out:` that `body` selects, in families 0 to 2 of its own. */
function inFamilies(body: string): string[] {
  const out = execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    {
      input: `BEGIN; ${MIGRATION} ${MIGRATION}
        ${[0, 1, 2].map((i) => `INSERT INTO families (id, name, join_code, setup_completed) VALUES ('${id(i)}', 'claude-keep-${i}', 'CLAUDEKP${i}', true);
          INSERT INTO settings (family_id, key, value) VALUES ('${id(i)}', 'timezone', '"UTC"');`).join("\n")}
        SET LOCAL client_min_messages = error;
        ${body}
        ROLLBACK;`,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  return out.split("\n").filter((l) => l.startsWith("out:")).map((l) => l.slice(4));
}

const PURGE = "DO $$ BEGIN PERFORM purge_family_history(); END $$;";
const ago = (n: number) => `now() - interval '${n} days'`;

test("messages: only read ones, 90 days after they were read", () => {
  const message = (body: string, created: number, read: number | null) =>
    `INSERT INTO messages (family_id, body, created_at, acknowledged_at) VALUES ('${id(0)}', '${body}', ${ago(created)}, ${read === null ? "NULL" : ago(read)});`;
  expect(inFamilies(`
    ${message("unread for years", 1000, null)} ${message("read long ago", 100, 91)} ${message("old, read lately", 1000, 89)}
    ${PURGE}
    SELECT 'out:' || body FROM messages WHERE family_id = '${id(0)}' ORDER BY body;`)).toEqual(["old, read lately", "unread for years"]);
});

test("timers: 7 days after they were dismissed or ran out, never one that runs or is paused", () => {
  const timer = (label: string, started: number, days: number, more: { dismissed?: number; paused?: number; pausedDays?: number } = {}) =>
    `INSERT INTO timers (family_id, label, started_at, duration_seconds, paused_seconds, dismissed_at, paused_at)
     VALUES ('${id(0)}', '${label}', ${ago(started)}, ${Math.round(days * 86400)}, ${(more.pausedDays ?? 0) * 86400},
             ${more.dismissed === undefined ? "NULL" : ago(more.dismissed)}, ${more.paused === undefined ? "NULL" : ago(more.paused)});`;
  expect(inFamilies(`
    ${timer("dismissed 8 days ago", 9, 0.01, { dismissed: 8 })}
    ${timer("dismissed 6 days ago", 9, 0.01, { dismissed: 6 })}
    ${timer("ran out 8 days ago", 9, 1)}
    ${timer("ran out 6 days ago", 9, 3)}
    ${timer("still running", 30, 60)}
    ${timer("running after a long pause", 30, 5, { pausedDays: 26 })}
    ${timer("paused for months", 100, 0.01, { paused: 99 })}
    ${PURGE}
    SELECT 'out:' || label FROM timers WHERE family_id = '${id(0)}' ORDER BY label COLLATE "C";`))
    .toEqual(["dismissed 6 days ago", "paused for months", "ran out 6 days ago", "running after a long pause", "still running"]);
});

test("assistant requests: a year after they were decided, never one that waits", () => {
  const request = (name: string, status: string, created: number, decided: number | null) =>
    `INSERT INTO assistant_action_requests (family_id, client_name, entity_id, entity_name, domain, service, status, created_at, expires_at, decided_at)
     VALUES ('${id(0)}', 'claude', 'light.x', '${name}', 'light', 'turn_on', '${status}', ${ago(created)}, ${ago(created)}, ${decided === null ? "NULL" : ago(decided)});`;
  expect(inFamilies(`
    ${request("done long ago", "done", 367, 367)} ${request("denied lately", "denied", 367, 300)}
    ${request("expired, never decided", "expired", 367, null)} ${request("waiting", "pending", 400, null)}
    ${PURGE}
    SELECT 'out:' || entity_name FROM assistant_action_requests WHERE family_id = '${id(0)}' ORDER BY entity_name;`)).toEqual(["denied lately", "waiting"]);
});

/** A daily task tracked since 400 days ago, with these days written down. */
const task = (family: number, days: string) => `
  INSERT INTO todos (id, family_id, title, recurrence, track_completion) VALUES ('${id(50 + family)}', '${id(family)}', 'claude-dishes', 'daily', true);
  SELECT set_config('kinboard.todo_system', 'on', true);
  UPDATE todos SET schedule_start_day = family_today(family_id) - 400, schedule_anchor_day = family_today(family_id) - 400,
                   tracking_started_day = family_today(family_id) - 400 WHERE id = '${id(50 + family)}';
  SELECT set_config('kinboard.todo_system', 'off', true);
  INSERT INTO todo_occurrences (family_id, todo_id, day, status)
  SELECT '${id(family)}', '${id(50 + family)}', family_today('${id(family)}') - d, s FROM (VALUES ${days}) v(d, s);`;
const left = (family: number) => `SELECT 'out:' || coalesce(string_agg((family_today(family_id) - day) || status, ' ' ORDER BY day), '') FROM todo_occurrences WHERE family_id = '${id(family)}';`;
const retention = (family: number, value: string) => `INSERT INTO settings (family_id, key, value) VALUES ('${id(family)}', 'task_log', '${value}');`;

test("task days go with the task log's setting; an open one and the last two done stay", () => {
  const days = "(300, 'open'), (200, 'done'), (190, 'done'), (180, 'done'), (100, 'missed'), (60, 'missed'), (20, 'missed')";
  expect(inFamilies(`
    ${[0, 1, 2].map((f) => task(f, days)).join("\n")}
    ${retention(1, '{"retentionDays": 30}')} ${retention(2, '{"retentionDays": 0}')}
    ${PURGE} ${left(0)} ${left(1)} ${left(2)}`)).toEqual([
    "300open 190done 180done 60missed 20missed",
    "300open 190done 180done 20missed",
    "300open 200done 190done 180done 100missed 60missed 20missed",
  ]);
});

test("days done and cleaned up do not come back as missed, also with a longer retention later", () => {
  // Done every day for 400 days: nothing missed, so the pass that writes missed days starts at the first tracked one.
  const lines = inFamilies(`
    ${task(0, "(0, 'open')")}
    INSERT INTO todo_occurrences (family_id, todo_id, day, status)
    SELECT '${id(0)}', '${id(50)}', family_today('${id(0)}') - d, 'done' FROM generate_series(1, 400) d;
    ${PURGE}
    ${retention(0, '{"retentionDays": 365}')}
    DO $$ BEGIN PERFORM close_todo_days(); END $$;
    SELECT 'out:' || status || ' ' || count(*) FROM todo_occurrences WHERE family_id = '${id(0)}' GROUP BY status ORDER BY status;
    SELECT 'out:since ' || (family_today(family_id) - tracking_started_day) FROM todos WHERE id = '${id(50)}';
    SELECT 'out:log ' || count(*) FROM todo_events WHERE todo_id = '${id(50)}' AND kind = 'edited';`);
  expect(lines).toEqual(["done 90", "open 1", "since 90", "log 0"]);
});

test("one family whose rows cannot be deleted leaves the others' clean-up alone, and keeps all of its own", () => {
  const read = (f: number) => `INSERT INTO messages (family_id, body, acknowledged_at) VALUES ('${id(f)}', 'claude', ${ago(100)});
    INSERT INTO timers (family_id, duration_seconds, started_at, dismissed_at) VALUES ('${id(f)}', 60, ${ago(100)}, ${ago(100)});`;
  expect(inFamilies(`
    ${read(0)} ${read(1)}
    CREATE FUNCTION pg_temp.claude_stuck() RETURNS trigger LANGUAGE plpgsql AS $f$
      BEGIN IF OLD.family_id = '${id(0)}' THEN RAISE EXCEPTION 'stuck'; END IF; RETURN OLD; END $f$;
    CREATE TRIGGER aa_claude_stuck BEFORE DELETE ON timers FOR EACH ROW EXECUTE FUNCTION pg_temp.claude_stuck();
    ${PURGE}
    ${[0, 1].map((f) => `SELECT 'out:' || (SELECT count(*) FROM messages WHERE family_id = '${id(f)}') || (SELECT count(*) FROM timers WHERE family_id = '${id(f)}');`).join("\n")}`))
    .toEqual(["11", "00"]);
});

test("only the server may call it", () => {
  expect(inFamilies(`SELECT 'out:' || r || ' ' || has_function_privilege(r, 'public.purge_family_history()', 'EXECUTE') FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r;`))
    .toEqual(["anon false", "authenticated false", "service_role true"]);
});
