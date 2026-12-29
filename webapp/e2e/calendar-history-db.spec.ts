import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CALENDAR_HISTORY_DAYS } from "../src/lib/calendar-sync-range";
import { acquireWholeDatabase, dbContainer, releaseWholeDatabase } from "./whole-database";

/**
 * The nightly clean-up of subscribed calendars
 * (migrations/158_calendar_history.sql): what a sync no longer deletes goes
 * after two years, and nothing else does. It runs over every family, so the
 * test is one transaction that is rolled back. Needs a running stack.
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");

const MIGRATION = readFileSync(join(process.cwd(), "docker", "migrations", "158_calendar_history.sql"), "utf8");
const id = (n: number) => `c1a0de00-0158-4000-8000-0000000000${String(n).padStart(2, "0")}`;

test.beforeEach(acquireWholeDatabase);
test.afterEach(releaseWholeDatabase);

function run(body: string): string[] {
  const out = execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"], {
    input: `BEGIN; ${MIGRATION} ${MIGRATION}
      INSERT INTO families (id, name, join_code, setup_completed) VALUES ('${id(1)}', 'claude-past', 'CLAUDEPAST', true);
      INSERT INTO calendars (id, family_id, name, ics_url, caldav_url) VALUES
        ('${id(11)}', '${id(1)}', 'feed', 'https://ics.invalid/a.ics', NULL),
        ('${id(12)}', '${id(1)}', 'dav', NULL, 'https://dav.invalid/a/'),
        ('${id(13)}', '${id(1)}', 'own', NULL, NULL);
      ${body} ROLLBACK;`,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
  return out.split("\n").filter((l) => l.startsWith("out:")).map((l) => l.slice(4));
}
const event = (cal: number, title: string, source: string | null, began: number, ended = began) =>
  `INSERT INTO events (calendar_id, title, google_event_id, start_at, end_at) VALUES ('${id(cal)}', '${title}', ${source ? `'${source}'` : "NULL"},
     now() - interval '${began} days', now() - interval '${ended} days' + interval '1 hour');`;

test("a subscribed event goes after two years; one that still runs, was never sent or is the family's own stays", () => {
  const old = CALENDAR_HISTORY_DAYS + 1;
  expect(run(`
    ${event(11, "feed old", "ics:a", old)} ${event(11, "feed two years", "ics:b", CALENDAR_HISTORY_DAYS - 1)}
    ${event(11, "feed long running", "ics:c", old, 5)}
    ${event(12, "dav old", "caldav:a", old)} ${event(12, "dav never sent", null, old)}
    ${event(12, "dav changed", "caldav:b", old)}
    UPDATE events SET title = 'dav unsent change', unsent_at = now() WHERE title = 'dav changed' AND calendar_id = '${id(12)}';
    ${event(13, "own old", null, old)} ${event(13, "own with an id", "ics:z", old)}
    DO $$ BEGIN PERFORM purge_calendar_history(); PERFORM purge_calendar_history(); END $$;
    SELECT 'out:' || title FROM events WHERE calendar_id IN ('${id(11)}', '${id(12)}', '${id(13)}') ORDER BY title COLLATE "C";`))
    .toEqual(["dav never sent", "dav unsent change", "feed long running", "feed two years", "own old", "own with an id"]);
});

test("a calendar that is removed takes its past along, and screens cannot call the clean-up", () => {
  expect(run(`
    ${event(11, "feed old", "ics:a", 500)}
    DELETE FROM calendars WHERE id = '${id(11)}';
    SELECT 'out:' || count(*) FROM events WHERE calendar_id = '${id(11)}';
    SELECT 'out:' || has_function_privilege('authenticated', 'purge_calendar_history()', 'EXECUTE');`)).toEqual(["0", "false"]);
});
