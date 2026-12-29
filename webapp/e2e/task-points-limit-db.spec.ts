import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { acquireWholeDatabase, dbContainer, releaseWholeDatabase } from "./whole-database";

/**
 * Above the family's limit, giving a task points needs the settings PIN
 * (migrations/159_task_points_limit.sql). The screens write `todos`
 * themselves, so the database holds the rule: each test is one transaction
 * that writes as a screen, the Integration API or the server would, and is
 * rolled back. Needs a running stack.
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");

const MIGRATION = readFileSync(join(process.cwd(), "docker", "migrations", "159_task_points_limit.sql"), "utf8");
const id = (n: number) => `c1a0de00-0159-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const FAMILY = id(1);
const [DEVICE, OTHER_DEVICE, TASK, BIG_TASK] = [id(2), id(3), id(4), id(5)];

test.beforeEach(acquireWholeDatabase);
test.afterEach(releaseWholeDatabase);

const PIN = `INSERT INTO integration_secrets (family_id, key, value) VALUES ('${FAMILY}', 'settings_pin', '{"pin": "4711"}');`;
const limit = (value: string) => `INSERT INTO settings (family_id, key, value) VALUES ('${FAMILY}', 'task_points_limit', '${value}');`;
const as = (role: string, claims: object, headers: object, sql: string) => `
  SELECT set_config('request.jwt.claims', '${JSON.stringify(claims)}', true), set_config('request.headers', '${JSON.stringify(headers)}', true) \\g /dev/null
  SET LOCAL ROLE ${role};
  DO $try$ DECLARE d TEXT; h TEXT; BEGIN
    ${sql}
    PERFORM set_config('claude.out', 'saved', true);
  EXCEPTION WHEN insufficient_privilege THEN
    GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL, h = PG_EXCEPTION_HINT;
    PERFORM set_config('claude.out', h || ' ' || d, true);
  END $try$;
  RESET ROLE;
  SELECT 'out:' || current_setting('claude.out');`;
const screen = (sql: string, device = DEVICE, headers: object = {}) =>
  as("authenticated", { role: "authenticated", family_id: FAMILY, device_id: device }, headers, sql);
const api = (sql: string, headers: object = {}) => as("service_role", { role: "service_role" }, { "x-tiedenwerk-actor": "integration", ...headers }, sql);
const server = (sql: string) => as("service_role", { role: "service_role" }, {}, sql);
const add = (points: number, extra = "") => `INSERT INTO todos (family_id, title, points${extra ? ", recurrence" : ""}) VALUES ('${FAMILY}', 'claude', ${points}${extra ? `, '${extra}'` : ""});`;
const edit = (set: string, task = TASK) => `UPDATE todos SET ${set} WHERE id = '${task}';`;

/** What each write came to: "saved", or the refusal's hint and limit. */
function run(body: string): string[] {
  const out = execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"], {
    input: `BEGIN; SET LOCAL client_min_messages = error; ${MIGRATION} ${MIGRATION}
      INSERT INTO families (id, name, join_code, setup_completed) VALUES ('${FAMILY}', 'claude-points', 'CLAUDEPNTS', true);
      INSERT INTO devices (id, family_id, name, hardware_id) VALUES ('${DEVICE}', '${FAMILY}', 'claude-a', 'claude-points-a'), ('${OTHER_DEVICE}', '${FAMILY}', 'claude-b', 'claude-points-b');
      INSERT INTO device_sessions (family_id, device_id, token_hash, expires_at) VALUES
        ('${FAMILY}', '${DEVICE}', 'claude-points-a', now() + interval '1 day'), ('${FAMILY}', '${OTHER_DEVICE}', 'claude-points-b', now() + interval '1 day');
      INSERT INTO todos (id, family_id, title, points) VALUES ('${TASK}', '${FAMILY}', 'small', 5), ('${BIG_TASK}', '${FAMILY}', 'big', 500);
      ${body} ROLLBACK;`,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
  return out.split("\n").filter((l) => l.startsWith("out:")).map((l) => l.slice(4));
}
const REFUSED = "task_points_pin 100";

test("without a PIN a screen gives as many points as it likes", () => {
  expect(run(screen(add(5000)) + screen(edit("points = 900")))).toEqual(["saved", "saved"]);
});

test("with a PIN: up to the limit, and above it neither new nor by an edit", () => {
  expect(run(PIN + screen(add(100)) + screen(add(101)) + screen(edit("points = 100")) + screen(edit("points = 101"))))
    .toEqual(["saved", REFUSED, "saved", REFUSED]);
});

test("a task keeps what it has: rename, tick, fewer points and back from the bin; a repetition would pay it again", () => {
  expect(run(PIN
    + screen(edit("title = 'renamed'", BIG_TASK)) + screen(edit("completed = true", BIG_TASK)) + screen(edit("completed = false", BIG_TASK))
    + screen(`DELETE FROM todos WHERE id = '${BIG_TASK}';`) + server(edit("deleted_at = NULL", BIG_TASK))
    + screen(edit("recurrence = 'daily'", BIG_TASK)) + screen(edit("points = 501", BIG_TASK)) + screen(edit("points = 300", BIG_TASK))
    + screen(edit("points = 400", BIG_TASK)) + screen(add(500, "daily"))))
    .toEqual(["saved", "saved", "saved", "saved", "saved", REFUSED, REFUSED, "saved", REFUSED, REFUSED]);
});

test("the family's own limit counts, and one that is none reads as 100", () => {
  expect(run(PIN + limit("20") + screen(add(20)) + screen(add(21)))).toEqual(["saved", "task_points_pin 20"]);
  expect(run(PIN + limit("0") + screen(add(1)) + screen(add(0)))).toEqual(["task_points_pin 0", "saved"]);
  for (const odd of ['"5000"', '{"limit": 5000}', "null"]) expect(run(PIN + limit(odd) + screen(add(101))), odd).toEqual([REFUSED]);
  expect(run(PIN + limit("1e30") + screen(add(9000)))).toEqual(["saved"]);
});

test("a device that entered the PIN may: for Settings until that runs out, for one task once", () => {
  const session = (set: string) => `UPDATE device_sessions SET ${set} WHERE device_id = '${DEVICE}';`;
  expect(run(PIN + session("settings_unlocked_until = now() + interval '5 minutes'") + screen(add(500)) + screen(add(500)) + screen(add(500), OTHER_DEVICE)
    + session("settings_unlocked_until = now() - interval '1 second'") + screen(add(500)))).toEqual(["saved", "saved", REFUSED, REFUSED]);
  const approved = (points: number, minutes: number) => session(`task_points_approved = ${points}, task_points_approved_until = now() + interval '${minutes} minutes'`);
  expect(run(PIN + approved(300, 2) + screen(add(301)) + screen(add(300), OTHER_DEVICE) + screen(add(300)) + screen(add(300))
    + approved(300, -1) + screen(add(300)) + approved(300, 2) + session("revoked_at = now()") + screen(add(300))))
    .toEqual([REFUSED, REFUSED, "saved", REFUSED, REFUSED, REFUSED]);
});

test("the Integration API is held to it unless its route says otherwise; a screen cannot say so", () => {
  expect(run(PIN + api(add(100)) + api(add(101)) + api(edit("points = 101")) + api(edit("deleted_at = NULL", BIG_TASK))
    + api(add(5000), { "x-tiedenwerk-points": "any" }) + server(add(5000))
    + screen(add(5000), DEVICE, { "x-tiedenwerk-points": "any", "x-tiedenwerk-actor": "server" })))
    .toEqual(["saved", REFUSED, REFUSED, "saved", "saved", "saved", REFUSED]);
});

test("a screen can neither read nor write what the PIN was entered for", () => {
  expect(run(`SELECT 'out:' || has_table_privilege('authenticated', 'device_sessions', 'SELECT, INSERT, UPDATE, DELETE');
    SELECT 'out:' || has_table_privilege('authenticated', 'settings', 'INSERT, UPDATE, DELETE');`)).toEqual(["false", "false"]);
});
