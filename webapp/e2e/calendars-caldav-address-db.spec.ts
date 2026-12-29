import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { acquireWholeDatabase, dbContainer, releaseWholeDatabase } from "./whole-database";

/**
 * A CalDAV calendar's address is written by the server only
 * (migrations/131_calendars_caldav_address_server_only.sql). Everything else
 * the browser does with a calendar keeps working, and so does every write of
 * the server's.
 *
 * Against the stack's database, in a family of its own, removed afterwards.
 * Needs a running stack: FAMILY_CODE says there is one (e2e.yml sets it).
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");
test.describe.configure({ mode: "serial" });

const MIGRATION = readFileSync(
  join(process.cwd(), "docker", "migrations", "131_calendars_caldav_address_server_only.sql"), "utf8");
test.beforeEach(acquireWholeDatabase);

const FAMILY = "c1a0de00-0131-4000-8000-00000000f001";
const DAV = "c1a0de00-0131-4000-8000-00000000ca01";
const LOCAL = "c1a0de00-0131-4000-8000-00000000ca02";
const OTHER_ID = "c1a0de00-0131-4000-8000-00000000ca03";
const URL_ = "https://dav.invalid/cal/family/";
const SERVER = "https://dav.invalid/";
const REFUSED = /a CalDAV address is (set|changed) by the server only/;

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

const address = (id = DAV) => psql(`SELECT caldav_url || ' ' || caldav_server_url FROM calendars WHERE id = '${id}'`);

// Fresh rows for every test, and 131 applied as migrate.sh would.
test.beforeEach(() => {
  psql(MIGRATION);
  purge();
  psql(`INSERT INTO families (id, name, join_code, setup_completed) VALUES ('${FAMILY}', 'claude-caldav-address', 'CLAUDECDAV31', true);
    INSERT INTO calendars (id, family_id, name, color, caldav_url, caldav_server_url) VALUES
      ('${DAV}', '${FAMILY}', 'claude-dav', '#112233', '${URL_}', '${SERVER}');
    INSERT INTO calendars (id, family_id, name, color) VALUES ('${LOCAL}', '${FAMILY}', 'claude-local', '#112233');`);
});
test.afterEach(() => {
  purge();
  releaseWholeDatabase();
});

test("a family token cannot change either address, or clear it", () => {
  for (const set of [
    "caldav_url = 'https://other.invalid/'",
    "caldav_server_url = 'https://other.invalid/'",
    "caldav_server_url = NULL",
    "caldav_url = NULL",
    "name = 'x', caldav_server_url = 'https://other.invalid/'",
  ]) {
    const res = as("authenticated", `UPDATE calendars SET ${set} WHERE id = '${DAV}';`);
    expect(res.ok, set).toBe(false);
    expect(res.out, set).toMatch(REFUSED);
  }
  expect(address()).toBe(`${URL_} ${SERVER}`);
});

test("a family token cannot turn a local calendar into a CalDAV one, or add one", () => {
  const turn = as("authenticated", `UPDATE calendars SET caldav_url = '${URL_}' WHERE id = '${LOCAL}';`);
  expect(turn.out).toMatch(REFUSED);
  for (const column of ["caldav_url", "caldav_server_url"]) {
    const add = as("authenticated",
      `INSERT INTO calendars (family_id, name, color, ${column}) VALUES ('${FAMILY}', 'claude-x', '#112233', '${URL_}');`);
    expect(add.out, column).toMatch(REFUSED);
  }
  // PostgREST's upsert: the same INSERT, ending in an UPDATE.
  const upsert = as("authenticated",
    `INSERT INTO calendars (id, family_id, name, color) VALUES ('${DAV}', '${FAMILY}', 'claude-x', '#112233')
     ON CONFLICT (id) DO UPDATE SET caldav_url = 'https://other.invalid/';`);
  expect(upsert.out).toMatch(REFUSED);
  expect(address()).toBe(`${URL_} ${SERVER}`);
  expect(psql(`SELECT count(*) FROM calendars WHERE family_id = '${FAMILY}'`)).toBe("2");
});

test("a CalDAV calendar keeps its id", () => {
  const res = as("authenticated", `UPDATE calendars SET id = '${OTHER_ID}' WHERE id = '${DAV}';`);
  expect(res.out).toMatch(REFUSED);
  expect(address()).toBe(`${URL_} ${SERVER}`);
});

test("the anon role changes nothing either", () => {
  as("anon", `UPDATE calendars SET caldav_url = 'https://other.invalid/' WHERE id = '${DAV}';`);
  expect(address()).toBe(`${URL_} ${SERVER}`);
  const add = as("anon",
    `INSERT INTO calendars (family_id, name, color, caldav_url) VALUES ('${FAMILY}', 'claude-x', '#112233', '${URL_}');`);
  expect(add.ok).toBe(false);
});

test("what the browser does with calendars still works", () => {
  for (const sql of [
    `UPDATE calendars SET name = 'claude-renamed', color = '#445566', is_holidays = true WHERE id = '${DAV}';`,
    // A row written back whole, its address unchanged.
    `UPDATE calendars SET name = 'claude-dav', caldav_url = '${URL_}', caldav_server_url = '${SERVER}' WHERE id = '${DAV}';`,
    `INSERT INTO calendars (family_id, name, color) VALUES ('${FAMILY}', 'claude-new-local', '#112233');`,
    `INSERT INTO calendars (family_id, name, color, google_calendar_id) VALUES ('${FAMILY}', 'claude-new-google', '#112233', 'claude-131');`,
    `UPDATE calendars SET name = 'claude-local-2' WHERE id = '${LOCAL}';`,
    `DELETE FROM calendars WHERE id = '${LOCAL}';`,
    `DELETE FROM calendars WHERE id = '${DAV}';`,
  ]) {
    const res = as("authenticated", sql);
    expect(res.ok, `${sql}\n${res.out}`).toBe(true);
  }
  expect(psql(`SELECT string_agg(name, ',' ORDER BY name) FROM calendars WHERE family_id = '${FAMILY}'`))
    .toBe("claude-new-google,claude-new-local");
});

test("the server adds and changes CalDAV calendars, as connecting, sync and import do", () => {
  for (const sql of [
    `INSERT INTO calendars (id, family_id, name, color, caldav_url, caldav_server_url)
       VALUES ('${OTHER_ID}', '${FAMILY}', 'claude-imported', '#112233', '${URL_}2/', '${SERVER}');`,
    `UPDATE calendars SET caldav_ctag = 'c1', caldav_last_error = NULL WHERE id = '${DAV}';`,
    `UPDATE calendars SET caldav_url = 'https://new.invalid/c/', caldav_server_url = 'https://new.invalid/' WHERE id = '${DAV}';`,
  ]) {
    const res = as("service_role", sql);
    expect(res.ok, `${sql}\n${res.out}`).toBe(true);
  }
  expect(address()).toBe("https://new.invalid/c/ https://new.invalid/");
  expect(address(OTHER_ID)).toBe(`${URL_}2/ ${SERVER}`);
});

test("the migration runs again: one trigger, a SECURITY INVOKER function", () => {
  psql(MIGRATION);
  expect(psql(`SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.calendars'::regclass
    AND tgname = 'calendars_caldav_address_server_only'`)).toBe("1");
  expect(psql(`SELECT prosecdef FROM pg_proc WHERE proname = 'calendars_caldav_address_server_only'`)).toBe("f");
});
