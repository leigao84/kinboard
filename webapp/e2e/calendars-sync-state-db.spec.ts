import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { acquireWholeDatabase, dbContainer, releaseWholeDatabase } from "./whole-database";

/**
 * migrations/139_calendars_sync_state.sql: three nullable columns on
 * calendars, safe to add twice. The server writes them; the browser clears
 * the feed's error when it saves another address.
 *
 * Against the stack's database, in a family of its own, removed afterwards.
 */
test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");
test.describe.configure({ mode: "serial" });
test.beforeEach(acquireWholeDatabase);

const MIGRATION = readFileSync(join(process.cwd(), "docker", "migrations", "139_calendars_sync_state.sql"), "utf8");
const FAMILY = "c1a0de00-0139-4000-8000-00000000f002";
const FEED = "c1a0de00-0139-4000-8000-00000000ca02";

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
  ).trim();
}
const as = (role: string, sql: string) => psql(`BEGIN;
  SELECT set_config('request.jwt.claims', '{"family_id":"${FAMILY}"}', true) IS NULL;
  SET LOCAL ROLE ${role};
  ${sql}
  COMMIT;`);
const purge = () => psql(`DELETE FROM calendars WHERE family_id = '${FAMILY}'; DELETE FROM families WHERE id = '${FAMILY}';`);

test.afterEach(() => {
  purge();
  releaseWholeDatabase();
});

test("applied twice, it leaves existing calendars alone and both writers can use it", () => {
  psql(MIGRATION);
  purge();
  psql(`INSERT INTO families (id, name, join_code, setup_completed) VALUES ('${FAMILY}', 'claude-sync-state', 'CLAUDESYNC39', true);
    INSERT INTO calendars (id, family_id, name, color, ics_url) VALUES ('${FEED}', '${FAMILY}', 'claude-feed', '#112233', 'https://ics.invalid/a.ics');`);
  const state = () => psql(`SELECT ics_last_error, last_full_sync_range_days, sync_write_failures FROM calendars WHERE id = '${FEED}'`);
  expect(state(), "nothing known yet: one full read").toBe("||");
  as("service_role", `UPDATE calendars SET ics_last_error = 'not_saved', last_full_sync_range_days = 365, sync_write_failures = 2 WHERE id = '${FEED}';`);
  psql(MIGRATION);
  expect(state()).toBe("not_saved|365|2");
  // Another address, set by the server (migrations/148).
  as("service_role", `UPDATE calendars SET ics_url = 'https://ics.invalid/b.ics', ics_etag = NULL, ics_last_error = NULL WHERE id = '${FEED}';`);
  expect(state()).toBe("|365|2");
});
