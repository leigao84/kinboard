import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { acquireWholeDatabase, dbContainer, releaseWholeDatabase } from "./whole-database";

/**
 * A calendar feed's address is written by the server only
 * (migrations/148_calendars_school_and_feed_address.sql), as a CalDAV
 * server's is. Everything else the browser does with a calendar keeps
 * working, and so does every write of the server's, an older image's too.
 * And `closes_school` is null for every calendar from before it.
 *
 * Against the stack's database, in a family of its own, removed afterwards.
 * Needs a running stack: FAMILY_CODE says there is one (e2e.yml sets it).
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");
test.describe.configure({ mode: "serial" });

const MIGRATION = readFileSync(join(process.cwd(), "docker", "migrations", "148_calendars_school_and_feed_address.sql"), "utf8");
test.beforeEach(acquireWholeDatabase);

const FAMILY = "c1a0de00-0148-4000-8000-00000000f001";
const FEED = "c1a0de00-0148-4000-8000-00000000ca01";
const LOCAL = "c1a0de00-0148-4000-8000-00000000ca02";
const URL_ = "https://ics.invalid/a.ics";
const REFUSED = /a calendar feed's address is set by the server only/;

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
  ).trim();
}

/** The statement as PostgREST runs it: the role, and a family token's claim. */
function as(role: "authenticated" | "anon" | "service_role", sql: string): { ok: boolean; out: string } {
  try {
    const out = psql(`BEGIN;
      SELECT set_config('request.jwt.claims', '{"family_id":"${FAMILY}"}', true);
      SET LOCAL ROLE ${role};
      ${sql}
      COMMIT;`);
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: String((e as { stderr?: string }).stderr ?? e) };
  }
}

function purge() {
  psql(`SELECT set_config('kinboard.hard_delete', 'on', false);
    DELETE FROM calendars WHERE family_id = '${FAMILY}';
    DELETE FROM families WHERE id = '${FAMILY}';`);
}

const address = (id = FEED) => psql(`SELECT coalesce(ics_url, '-') FROM calendars WHERE id = '${id}'`);

// Fresh rows for every test, and 148 applied as migrate.sh would.
test.beforeEach(() => {
  psql(MIGRATION);
  purge();
  psql(`INSERT INTO families (id, name, join_code, setup_completed) VALUES ('${FAMILY}', 'claude-feed-address', 'CLAUDEFEED48', true);
    INSERT INTO calendars (id, family_id, name, color, ics_url, is_holidays) VALUES ('${FEED}', '${FAMILY}', 'claude-feed', '#112233', '${URL_}', true);
    INSERT INTO calendars (id, family_id, name, color) VALUES ('${LOCAL}', '${FAMILY}', 'claude-local', '#112233');`);
});
test.afterEach(() => {
  purge();
  releaseWholeDatabase();
});

test("a family token cannot set, change or clear a feed's address", () => {
  for (const sql of [
    `UPDATE calendars SET ics_url = 'https://other.invalid/' WHERE id = '${FEED}';`,
    `UPDATE calendars SET name = 'x', ics_url = NULL WHERE id = '${FEED}';`,
    `UPDATE calendars SET ics_url = '${URL_}' WHERE id = '${LOCAL}';`,
    `INSERT INTO calendars (family_id, name, color, ics_url) VALUES ('${FAMILY}', 'claude-x', '#112233', '${URL_}');`,
    `INSERT INTO calendars (id, family_id, name, color) VALUES ('${FEED}', '${FAMILY}', 'claude-x', '#112233')
       ON CONFLICT (id) DO UPDATE SET ics_url = 'https://other.invalid/';`,
  ]) {
    const res = as("authenticated", sql);
    expect(res.ok, sql).toBe(false);
    expect(res.out, sql).toMatch(REFUSED);
  }
  expect(address()).toBe(URL_);
  expect(address(LOCAL)).toBe("-");
});

test("what the browser does with calendars still works", () => {
  for (const sql of [
    `UPDATE calendars SET name = 'claude-renamed', is_holidays = false, closes_school = true WHERE id = '${FEED}';`,
    `UPDATE calendars SET name = 'claude-feed', ics_url = '${URL_}' WHERE id = '${FEED}';`,
    `INSERT INTO calendars (family_id, name, color) VALUES ('${FAMILY}', 'claude-new-local', '#112233');`,
    `DELETE FROM calendars WHERE id = '${FEED}';`,
  ]) {
    const res = as("authenticated", sql);
    expect(res.ok, `${sql}\n${res.out}`).toBe(true);
  }
});

test("the server's writes pass: adding, another address, and a sync of an image from before", () => {
  for (const sql of [
    `INSERT INTO calendars (family_id, name, color, ics_url) VALUES ('${FAMILY}', 'claude-second', '#112233', '${URL_}2');`,
    `UPDATE calendars SET ics_etag = 'e1', last_synced_at = now() WHERE id = '${FEED}';`,
    `UPDATE calendars SET ics_url = 'https://new.invalid/', ics_etag = NULL WHERE id = '${FEED}';`,
  ]) {
    const res = as("service_role", sql);
    expect(res.ok, `${sql}\n${res.out}`).toBe(true);
  }
  expect(address()).toBe("https://new.invalid/");
});

test("applied again: nothing is filled in, one trigger, a SECURITY INVOKER function", () => {
  expect(psql(`SELECT is_holidays, closes_school IS NULL FROM calendars WHERE id = '${FEED}'`)).toBe("t|t");
  psql(`UPDATE calendars SET closes_school = false WHERE id = '${FEED}'`);
  psql(MIGRATION);
  expect(psql(`SELECT is_holidays, closes_school FROM calendars WHERE id = '${FEED}'`)).toBe("t|f");
  expect(psql(`SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.calendars'::regclass AND tgname = 'calendars_feed_address_server_only'`)).toBe("1");
  expect(psql(`SELECT prosecdef FROM pg_proc WHERE proname = 'calendars_feed_address_server_only'`)).toBe("f");
});
