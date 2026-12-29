import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { acquireWholeDatabase, dbContainer, releaseWholeDatabase } from "./whole-database";

/**
 * The note a change leaves on its event until its Google or CalDAV calendar
 * has it (migrations/149_events_unsent_changes.sql): made in the same write,
 * by the database, whoever then manages to send it. What sending does is in
 * event-unsent.spec.ts.
 *
 * Against the stack's database, in a family of its own, removed afterwards.
 * Needs a running stack: FAMILY_CODE says there is one (e2e.yml sets it).
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");
test.describe.configure({ mode: "serial" });

const MIGRATION = readFileSync(join(process.cwd(), "docker", "migrations", "149_events_unsent_changes.sql"), "utf8");
test.beforeEach(acquireWholeDatabase);

const id = (n: string) => `c1a0de00-0149-4000-8000-00000000${n}`;
const FAMILY = id("f001");
const PERSON = id("a001");
const [GOOGLE, DAV, LOCAL, FEED, READONLY] = ["ca01", "ca02", "ca03", "ca04", "ca05"].map(id);
const EVENT = id("e001");

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
  ).trim();
}
/** The statement as PostgREST runs it. */
const as = (role: "authenticated" | "service_role", sql: string) => psql(`BEGIN;
  SELECT set_config('request.jwt.claims', '{"family_id":"${FAMILY}"}', true);
  SET LOCAL ROLE ${role};
  ${sql}
  COMMIT;`);
const note = (event = EVENT) => {
  const [waiting, base, error, notice] = psql(`SELECT unsent_at IS NOT NULL, unsent_base, unsent_error, sync_notice FROM events WHERE id = '${event}'`).split("|");
  return { waiting: waiting === "t", base: base ? JSON.parse(base) : null, error: error || null, notice: notice || null };
};
const NOTHING = { waiting: false, base: null, error: null, notice: null };
const event = (calendar: string, columns = "", values = "") =>
  `INSERT INTO events (id, calendar_id, title, start_at, end_at, all_day, google_event_id${columns}) VALUES ('${EVENT}', '${calendar}', 'claude-Zahnarzt', '2026-12-10T09:00Z', '2026-12-10T10:00Z', false, 'src-1'${values});`;

function purge() {
  psql(`SELECT set_config('kinboard.hard_delete', 'on', false);
    DELETE FROM calendars WHERE family_id = '${FAMILY}';
    DELETE FROM people WHERE family_id = '${FAMILY}';
    DELETE FROM people WHERE family_id = '${FAMILY}';
    DELETE FROM families WHERE id = '${FAMILY}';`);
}

test.beforeEach(() => {
  psql(MIGRATION);
  purge();
  psql(`INSERT INTO families (id, name, join_code, setup_completed) VALUES ('${FAMILY}', 'claude-unsent', 'CLAUDEUNSE49', true);
    INSERT INTO people (id, family_id, name) VALUES ('${PERSON}', '${FAMILY}', 'claude-Mara');
    INSERT INTO calendars (id, family_id, name, color, google_calendar_id, caldav_url, ics_url, caldav_read_only) VALUES
      ('${GOOGLE}', '${FAMILY}', 'claude-g', '#112233', 'claude-149@g', NULL, NULL, false),
      ('${DAV}', '${FAMILY}', 'claude-d', '#112233', NULL, 'https://dav.invalid/c/', NULL, false),
      ('${LOCAL}', '${FAMILY}', 'claude-l', '#112233', NULL, NULL, NULL, false),
      ('${FEED}', '${FAMILY}', 'claude-i', '#112233', NULL, NULL, 'https://ics.invalid/a.ics', false),
      ('${READONLY}', '${FAMILY}', 'claude-r', '#112233', NULL, 'https://dav.invalid/r/', NULL, true);`);
});
test.afterEach(() => {
  purge();
  releaseWholeDatabase();
});

test("a screen's edit notes what each field held before; a second edit keeps the first", () => {
  psql(event(GOOGLE));
  expect(note()).toEqual(NOTHING);
  as("authenticated", `UPDATE events SET title = 'claude-B', person_id = '${PERSON}' WHERE id = '${EVENT}';`);
  expect(note()).toEqual({ waiting: true, base: { title: "claude-Zahnarzt", person_id: null }, error: null, notice: null });
  as("authenticated", `UPDATE events SET title = 'claude-C', start_at = '2026-12-10T14:00Z', end_at = '2026-12-10T15:00Z' WHERE id = '${EVENT}';`);
  const { base } = note();
  expect(base).toMatchObject({ title: "claude-Zahnarzt", person_id: null, times: { all_day: false, starts_on: null } });
  expect(new Date(base.times.start_at).toISOString()).toBe("2026-12-10T09:00:00.000Z");
});

test("an all-day event's days are part of its times", () => {
  psql(`INSERT INTO events (id, calendar_id, title, start_at, end_at, all_day, starts_on, ends_on, google_event_id)
    VALUES ('${EVENT}', '${GOOGLE}', 'claude-Ferien', now(), now(), true, '2026-12-10', '2026-12-11', 'src-1');`);
  as("authenticated", `UPDATE events SET starts_on = '2026-12-12', ends_on = '2026-12-13' WHERE id = '${EVENT}';`);
  expect(note().base).toMatchObject({ times: { all_day: true, starts_on: "2026-12-10", ends_on: "2026-12-11" } });
});

test("saved without a change, or changed in something the other calendar has no field for: nothing to send", () => {
  psql(event(DAV));
  as("authenticated", `UPDATE events SET title = title, updated_at = now(), person_id = '${PERSON}' WHERE id = '${EVENT}';`);
  expect(note()).toEqual(NOTHING);
  as("authenticated", `UPDATE events SET location = 'claude-Praxis' WHERE id = '${EVENT}';`);
  expect(note()).toMatchObject({ waiting: true, base: { location: null } });
});

test("a new event waits until it is there; one in a calendar of our own, a feed or a read-only one never does", () => {
  for (const [calendar, waits] of [[GOOGLE, true], [DAV, true], [LOCAL, false], [FEED, false], [READONLY, false]] as const) {
    as("authenticated", event(calendar).replace("'src-1'", "NULL"));
    expect(note().waiting, calendar).toBe(waits);
    as("authenticated", `UPDATE events SET title = 'claude-B' WHERE id = '${EVENT}';`);
    expect(note().waiting, calendar).toBe(waits);
    psql(`DELETE FROM events WHERE id = '${EVENT}'`);
  }
});

test("a screen cannot write the note itself", () => {
  psql(event(GOOGLE));
  as("authenticated", `UPDATE events SET unsent_at = now(), unsent_base = '{"title":"x"}', unsent_error = 'gone', sync_notice = '{"a":1}' WHERE id = '${EVENT}';`);
  expect(note()).toEqual(NOTHING);
  as("authenticated", `UPDATE events SET title = 'claude-B' WHERE id = '${EVENT}';`);
  as("authenticated", `UPDATE events SET unsent_at = NULL, unsent_base = NULL WHERE id = '${EVENT}';`);
  expect(note()).toMatchObject({ waiting: true, base: { title: "claude-Zahnarzt" } });
});

test("the syncs' writes leave no note; the Integration API's, which ask for one, do", () => {
  as("service_role", event(GOOGLE));
  as("service_role", `UPDATE events SET title = 'claude-from-google', updated_at = now() WHERE id = '${EVENT}';`);
  expect(note()).toEqual(NOTHING);
  as("service_role", `UPDATE events SET title = 'claude-from-an-assistant', unsent_at = now() WHERE id = '${EVENT}';`);
  expect(note()).toMatchObject({ waiting: true, base: { title: "claude-from-google" } });
  as("service_role", `UPDATE events SET title = 'claude-local', unsent_at = now(), calendar_id = '${LOCAL}' WHERE id = '${EVENT}';`);
});

test("sent: the note goes; changed again meanwhile, the newer change stays, against what was sent", () => {
  psql(event(GOOGLE));
  const ticket = () => psql(`SELECT unsent_at FROM events WHERE id = '${EVENT}'`);
  as("authenticated", `UPDATE events SET title = 'claude-B' WHERE id = '${EVENT}';`);
  const first = ticket();
  as("authenticated", `UPDATE events SET title = 'claude-C' WHERE id = '${EVENT}';`);
  as("service_role", `SELECT event_change_sent('${EVENT}', '${first}', '{"title":"claude-B"}');`);
  expect(note()).toMatchObject({ waiting: true, base: { title: "claude-B" } });
  as("service_role", `SELECT event_change_sent('${EVENT}', '${ticket()}', '{"title":"claude-C"}');`);
  expect(note()).toEqual(NOTHING);
  // Not noted: nothing is.
  as("service_role", `SELECT event_change_sent('${EVENT}', '${first}', '{"title":"claude-B"}');`);
  expect(note()).toEqual(NOTHING);
  expect(() => as("authenticated", `SELECT event_change_sent('${EVENT}', now(), '{}');`)).toThrow(/permission denied/);
});

test("an edit after a refusal or a notice is a new change", () => {
  psql(event(GOOGLE));
  as("authenticated", `UPDATE events SET title = 'claude-B' WHERE id = '${EVENT}';`);
  as("service_role", `UPDATE events SET unsent_error = 'refused', sync_notice = '{"fields":["location"],"at":"2026-12-10"}' WHERE id = '${EVENT}';`);
  expect(note()).toMatchObject({ waiting: true, error: "refused" });
  as("authenticated", `UPDATE events SET title = 'claude-C' WHERE id = '${EVENT}';`);
  expect(note()).toEqual({ waiting: true, base: { title: "claude-Zahnarzt" }, error: null, notice: null });
});

test("applied again: events from before keep no note, one trigger, a SECURITY INVOKER function", () => {
  psql(event(GOOGLE).replace("'src-1'", "NULL"));
  psql(MIGRATION);
  expect(note()).toEqual(NOTHING);
  expect(psql(`SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.events'::regclass AND tgname = 'events_note_unsent'`)).toBe("1");
  expect(psql(`SELECT string_agg(prosecdef::text, ',') FROM pg_proc WHERE proname IN ('events_note_unsent', 'event_change_sent')`)).toBe("false,false");
});
