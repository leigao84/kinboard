import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SKIP_WITHOUT_DATABASE, dbContainer } from "./whole-database";

/**
 * The notification queue and log, messages and timers belong to the server
 * (migrations/137_notification_tables_server_only.sql), and a shopping item
 * or task the browser adds still queues its notification.
 *
 * Against the stack's database, inside BEGIN … ROLLBACK.
 */
test.skip(SKIP_WITHOUT_DATABASE, "no database container reachable, and no FAMILY_CODE promising a stack");

const MIGRATION = readFileSync(
  join(process.cwd(), "docker", "migrations", "137_notification_tables_server_only.sql"), "utf8");
const TABLES = ["messages", "notification_logs", "scheduled_notifications", "timers"];

const FAMILY = "0f0f0f0f-0000-4000-8000-000000137001";
const OTHER = "0f0f0f0f-0000-4000-8000-000000137002";
const MIRA = "0f0f0f0f-0000-4000-8000-000000137011";
const STRANGER = "0f0f0f0f-0000-4000-8000-000000137012";

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    { input: `BEGIN;\n${sql}\nROLLBACK;\n`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
  ).trim();
}

const seed = `
  INSERT INTO families (id, name, join_code) VALUES
    ('${FAMILY}', 'claude-notify', 'CLNOTIFY37'), ('${OTHER}', 'claude-notify-other', 'CLNOTIFY38');
  INSERT INTO people (id, family_id, name, color) VALUES
    ('${MIRA}', '${FAMILY}', 'claude-Mira', '#a855f7'), ('${STRANGER}', '${OTHER}', 'claude-Stranger', '#3b82f6');`;
/** As PostgREST runs a browser's request: the role, and the family token's claim. */
const asBrowser = `
  SELECT set_config('request.jwt.claims', '{"role":"authenticated","family_id":"${FAMILY}"}', true) IS NULL;
  SET LOCAL ROLE authenticated;`;

test("the browser holds nothing on the four tables, the server everything it needs", () => {
  const held = (role: string) => psql(`
    SELECT string_agg(t || ':' || p, ' ' ORDER BY t, p)
      FROM unnest(ARRAY['${TABLES.join("','")}']) t,
           unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p
     WHERE has_table_privilege('${role}', 'public.' || t, p) AND p <> 'TRUNCATE';`);
  expect(held("authenticated")).toBe("");
  expect(held("anon")).toBe("");
  expect(held("service_role")).toBe(TABLES.flatMap((t) => ["DELETE", "INSERT", "SELECT", "UPDATE"].map((p) => `${t}:${p}`)).join(" "));
});

for (const again of [false, true]) {
  test(`an item and a task added by the browser still queue their notification${again ? ", after a second run of the migration too" : ""}`, () => {
    const out = psql(`${seed}
      ${again ? MIGRATION : ""}
      ${asBrowser}
      INSERT INTO shopping_items (family_id, name) VALUES ('${FAMILY}', 'claude-Milch');
      INSERT INTO todos (family_id, title, person_id) VALUES ('${FAMILY}', 'claude-Müll', '${MIRA}');
      INSERT INTO todos (family_id, title) VALUES ('${FAMILY}', 'claude-Fenster');
      RESET ROLE;
      SELECT notification_type || ' ' || body FROM scheduled_notifications WHERE family_id = '${FAMILY}' ORDER BY 1;`);
    expect(out.split("\n").filter((line) => line.includes("claude-"))).toEqual([
      "shopping_collaborative claude-Milch",
      "todo_assigned claude-Müll → claude-Mira",
      "todo_created claude-Fenster",
    ]);
  });
}

test("a task's notification names a person of its own family only", () => {
  const out = psql(`${seed}
    ${asBrowser}
    INSERT INTO todos (family_id, title, person_id) VALUES ('${FAMILY}', 'claude-Müll', '${STRANGER}');
    RESET ROLE;
    SELECT 'queued:' || body || ':' || (data ->> 'person_name') FROM scheduled_notifications WHERE family_id = '${FAMILY}';`);
  expect(out).toContain("queued:claude-Müll:");
  expect(out).not.toContain("claude-Stranger");
});
