import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SKIP_WITHOUT_DATABASE, dbContainer } from "./whole-database";

/**
 * Migrations 141 (birthdays.notify_on_day) and 142 (what a job's row in
 * system_heartbeats says) against the running database, inside
 * BEGIN ... ROLLBACK: on tables from before them, applied twice.
 */

test.skip(SKIP_WITHOUT_DATABASE, "no database container reachable, and no FAMILY_CODE promising a stack");

const migration = (file: string) => readFileSync(join(__dirname, "..", "docker", "migrations", file), "utf8");
const BIRTHDAY = migration("141_birthday_on_the_day.sql");
const JOBS = migration("142_job_runs.sql");

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    { input: `BEGIN;\n${sql}\nROLLBACK;\n`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
  ).trim();
}

const FAMILY = "0f0f0f0f-0000-4000-8000-0000000b1d41";

test("141: no existing birthday gets a second reminder, a second run keeps a choice, and the browser can make it", () => {
  const out = psql(`
    ALTER TABLE public.birthdays DROP COLUMN IF EXISTS notify_on_day;
    INSERT INTO families (id, name, join_code) VALUES ('${FAMILY}', 'claude-birthday-day', 'CLBD' || upper(substr(md5(random()::text), 1, 6)));
    INSERT INTO birthdays (family_id, name, date, notify_days_before) VALUES ('${FAMILY}', 'Oma', '1941-05-09', 14), ('${FAMILY}', 'Tom', '1990-01-01', 0);
    ${BIRTHDAY}
    SELECT 'first:' || string_agg(name || '=' || notify_days_before || ',' || notify_on_day, ';' ORDER BY name) FROM birthdays WHERE family_id = '${FAMILY}';
    UPDATE birthdays SET notify_on_day = true WHERE family_id = '${FAMILY}' AND name = 'Oma';
    ${BIRTHDAY}
    SELECT 'second:' || string_agg(name || '=' || notify_on_day, ';' ORDER BY name) FROM birthdays WHERE family_id = '${FAMILY}';
    SELECT 'browser:' || has_column_privilege('authenticated', 'public.birthdays', 'notify_on_day', 'UPDATE')::text;`);
  expect(out).toContain("first:Oma=14,false;Tom=0,false");
  expect(out).toContain("second:Oma=true;Tom=false");
  expect(out).toContain("browser:true");
});

test("142: the worker's row stays, an older image still writes, and no browser role reads it", () => {
  const out = psql(`
    ALTER TABLE public.system_heartbeats DROP COLUMN IF EXISTS last_ok_at, DROP COLUMN IF EXISTS last_error;
    INSERT INTO system_heartbeats (job, last_run_at) VALUES ('claude-job', '2026-01-01T00:00:00Z');
    ${JOBS}
    ${JOBS}
    INSERT INTO system_heartbeats (job, last_run_at) VALUES ('claude-job', '2026-01-02T00:00:00Z')
      ON CONFLICT (job) DO UPDATE SET last_run_at = EXCLUDED.last_run_at;
    SELECT 'row:' || (last_run_at = '2026-01-02T00:00:00Z') || ',' || (last_ok_at IS NULL) || ',' || (last_error IS NULL) FROM system_heartbeats WHERE job = 'claude-job';
    SELECT 'roles:' || string_agg(r || '=' || has_table_privilege(r, 'public.system_heartbeats', 'SELECT'), ',' ORDER BY r) FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r;`);
  expect(out).toContain("row:true,true,true");
  expect(out).toContain("roles:anon=false,authenticated=false,service_role=true");
});
