import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "child_process";
import { randomBytes } from "crypto";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * The timetable page (/schedule) on an ordinary school day, rendered.
 *
 *   - At 07:30 it leads with today's lessons and today's bag, not the next
 *     school day's.
 *   - After the last lesson it turns to the next school day, or at Home's
 *     tomorrowFrom once the family set one.
 *   - Rows go by clock time, so a "0. Stunde" added later is the first row.
 *   - A gap between lessons is a free period; after the last lesson is nothing.
 *   - A failed read of the family says so, with a retry, instead of "no
 *     children"; a failed read of the timetable keeps the child picker.
 *   - Edit goes to that child's timetable in Settings.
 *
 * A throwaway family, two children (claude-Mira: a 0. Stunde and a gap on
 * Tuesday; claude-Jonas: one lesson a day). Run with --project=desktop and
 * --project=webkit. Needs FAMILY_CODE (a running stack).
 */
const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");

test.use({ serviceWorkers: "block", timezoneId: "Europe/Berlin" });
test.describe.configure({ mode: "serial", timeout: 120_000 });

let P = "";
const DEVICE = () => `claude-schedfocus-${P.split("-").at(-2)}-`;

function psql(sql: string, user = "postgres"): string {
  return execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", user, "-d", "postgres", "-tA", "-q", "-c", sql], {
    encoding: "utf8",
  }).trim();
}
const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

let familyId = "";
let joinCode = "";
let mira = "";
let jonas = "";

function put(key: string, value: unknown) {
  psql(
    `INSERT INTO settings (family_id, key, value) VALUES ('${familyId}', '${key}', ${quote(JSON.stringify(value))}::jsonb)
     ON CONFLICT (family_id, key) DO UPDATE SET value = EXCLUDED.value`,
  );
}

const lesson = (period: number, start: string, end: string, subject: string, room?: string) => ({
  period, start, end, subject, ...(room ? { room } : {}),
});
/** Mira, every weekday: Chor in the 0. Stunde (period 9, added last), a free 3rd period, Sport, Musik. */
const MIRA_DAY = [
  lesson(1, "08:00", "08:45", "Deutsch", "A12"),
  lesson(2, "08:50", "09:35", "Sport", "Halle"),
  lesson(4, "10:40", "11:25", "Musik"),
  lesson(9, "07:10", "07:55", "Chor"),
];
/** Jonas, every weekday: one lesson, Kunst. */
const JONAS_DAY = [lesson(1, "08:00", "08:45", "Kunst")];

function purge() {
  const stale = psql(`SELECT string_agg(id::text, ',') FROM families WHERE name LIKE '${P}%'`);
  for (const id of stale.split(",").filter(Boolean)) {
    psql(`DELETE FROM schedules WHERE family_id = '${id}'`);
    psql(`SET kinboard.hard_delete = 'on'; DELETE FROM subjects WHERE family_id = '${id}'`);
    psql(`SET kinboard.hard_delete = 'on'; DELETE FROM people WHERE family_id = '${id}'`);
    psql(`DELETE FROM families WHERE id = '${id}'`, "supabase_admin");
  }
  psql(`DELETE FROM devices WHERE hardware_id LIKE 'e2e-${DEVICE()}%'`);
}

test.beforeAll(({}, testInfo) => {
  P = `e2e-claude-schedfocus-${testInfo.project.name}-`;
  purge();
  joinCode = `SF${randomBytes(4).toString("hex").toUpperCase()}`;
  familyId = psql(
    `INSERT INTO families (name, join_code, setup_completed) VALUES ('${P}family', '${joinCode}', true) RETURNING id`,
  );
  put("holiday_region", { code: "DE-NI", chosen: true });
  put("school_holiday_sync", { enabled: false, region: null, group: null, pending: null, last_success_at: null, last_error_at: null, last_error: null });
  put("locale", "de");
  mira = psql(`INSERT INTO people (family_id, name, color, is_child) VALUES ('${familyId}', 'claude-Mira', '#a855f7', true) RETURNING id`);
  jonas = psql(`INSERT INTO people (family_id, name, color, is_child) VALUES ('${familyId}', 'claude-Jonas', '#3b82f6', true) RETURNING id`);
  for (let dow = 1; dow <= 5; dow++) {
    psql(`INSERT INTO schedules (family_id, person_id, day_of_week, time_slots) VALUES
      ('${familyId}', '${mira}', ${dow}, ${quote(JSON.stringify(MIRA_DAY))}::jsonb),
      ('${familyId}', '${jonas}', ${dow}, ${quote(JSON.stringify(JONAS_DAY))}::jsonb)`);
  }
  psql(`INSERT INTO subjects (family_id, name, color, icon) VALUES
    ('${familyId}', 'Sport', '#22c55e', 'Dumbbell'), ('${familyId}', 'Musik', '#a855f7', 'Music'),
    ('${familyId}', 'Deutsch', '#ef4444', 'BookOpen'), ('${familyId}', 'Chor', '#ec4899', 'Mic')`);
});

test.afterAll(() => {
  if (!familyId) return;
  purge();
  expect(psql(`SELECT count(*) FROM families WHERE name LIKE '${P}%'`)).toBe("0");
  expect(psql(`SELECT count(*) FROM devices WHERE hardware_id LIKE 'e2e-${DEVICE()}%'`)).toBe("0");
});

async function open(page: Page, device: string, at: string, width = 1440) {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  const base = test.info().project.use.baseURL ?? process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";
  await establishSession(page, joinCode, `${DEVICE()}${device}`);
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "de", url: base }]);
  await page.clock.setFixedTime(new Date(at));
  await page.goto("/schedule", { waitUntil: "domcontentloaded" });
}

const focus = (page: Page) => page.locator("[data-focus-day]");

// Tuesday 8 December 2026, a school day in Lower Saxony.
const TUE = "2026-12-08";

test("07:30: today's lessons and today's bag lead the page", async ({ page }) => {
  await open(page, "morning", `${TUE}T07:30:00+01:00`);
  await expect(focus(page)).toHaveAttribute("data-focus-day", TUE, { timeout: 60_000 });
  await expect(focus(page)).toHaveAttribute("data-focus-kind", "today");
  await expect(page.locator("#focus-day-title")).toHaveText("Heute, Dienstag");
  await expect(page.locator("[data-pack-for]")).toHaveAttribute("data-pack-for", TUE);
  await expect(page.locator("[data-pack-for]")).toHaveText("Für heute einpacken");
  // Today's Sport and Musik things are on it.
  await expect(focus(page)).toContainText("Turnschuhe");
  await expect(focus(page)).toContainText("Notenheft");
});

test("after the last lesson: the next school day", async ({ page }) => {
  await open(page, "afternoon", `${TUE}T14:00:00+01:00`);
  await expect(focus(page)).toHaveAttribute("data-focus-day", "2026-12-09", { timeout: 60_000 });
  await expect(focus(page)).toHaveAttribute("data-focus-kind", "next");
  await expect(page.locator("#focus-day-title")).toHaveText("Morgen, Mittwoch");
  await expect(page.locator("[data-pack-for]")).toHaveText("Für morgen einpacken");
});

test("with Home's tomorrowFrom set, the page turns over at that time", async ({ page }) => {
  put("schedule_widget", { perChild: false, equalSize: false, tomorrowFrom: "17:00" });
  try {
    await open(page, "tomorrowfrom", `${TUE}T14:00:00+01:00`);
    await expect(focus(page)).toHaveAttribute("data-focus-kind", "today", { timeout: 60_000 });
    await page.clock.setFixedTime(new Date(`${TUE}T17:30:00+01:00`));
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(focus(page)).toHaveAttribute("data-focus-kind", "next", { timeout: 60_000 });
    await expect(focus(page)).toHaveAttribute("data-focus-day", "2026-12-09");
  } finally {
    psql(`DELETE FROM settings WHERE family_id = '${familyId}' AND key = 'schedule_widget'`);
  }
});

test("rows go by time; a gap is a free period, after the last lesson is nothing", async ({ page }) => {
  await open(page, "grid", `${TUE}T07:30:00+01:00`);
  const table = page.locator("table");
  await expect(table).toBeVisible({ timeout: 60_000 });
  const rowHeads = table.locator("tbody th[scope=row]");
  // 0. Stunde (period 9, 07:10) first, then 1, 2, the free 3rd, 4.
  await expect(rowHeads.first()).toContainText("9.");
  await expect(rowHeads.first()).toContainText("07:10");
  await expect(rowHeads).toHaveCount(5);
  await expect(rowHeads.nth(3)).toContainText("3.");
  // Mira has no 3rd period on any day: five free cells in that row, one a day.
  await expect(table.locator("tbody tr").nth(3).getByText("Freistunde")).toHaveCount(5);
  // Jonas: one lesson a day, so nothing after it is a free period, and no rows past it.
  await page.getByRole("radio", { name: "claude-Jonas" }).click();
  await expect(rowHeads).toHaveCount(1);
  await expect(table.locator("tbody")).not.toContainText("Freistunde");
});

test("phone: rooms on the rows, and Edit goes to this child's timetable in Settings", async ({ page }) => {
  await open(page, "phone", `${TUE}T07:30:00+01:00`, 390);
  await expect(focus(page)).toBeVisible({ timeout: 60_000 });
  await expect(focus(page)).toContainText("Raum A12");
  const day = page.locator(`[data-week-day="${TUE}"]:visible`);
  await expect(day).toContainText("Raum Halle");
  const edit = page.getByRole("link", { name: "Stundenplan von claude-Mira bearbeiten" });
  await expect(edit).toHaveAttribute("href", `/settings/schedule?child=${mira}`);
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  expect(fits, "the page scrolls sideways").toBe(true);
});

test("a failed read of the family says so and offers a retry, not 'no children'", async ({ page }) => {
  let hits = 0;
  await page.route(/\/rest\/v1\/people\?/, (route) => {
    hits++;
    return route.fulfill({ status: 500, contentType: "application/json", body: '{"message":"boom (test)"}' });
  });
  await open(page, "people-error", `${TUE}T07:30:00+01:00`);
  await expect(page.getByText("Die Familie konnte nicht geladen werden")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Keine Kinder eingerichtet")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /erneut|nochmal|wiederholen/i })).toBeVisible();
  expect(hits).toBeGreaterThan(0);
});

test("a failed read of the timetable keeps the child picker and offers a retry", async ({ page }) => {
  let hits = 0;
  await page.route(/\/rest\/v1\/schedules\?/, (route) => {
    hits++;
    return route.fulfill({ status: 500, contentType: "application/json", body: '{"message":"boom (test)"}' });
  });
  await open(page, "schedule-error", `${TUE}T07:30:00+01:00`);
  await expect(page.getByText("Der Stundenplan von claude-Mira konnte nicht geladen werden")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("boom (test)")).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "claude-Jonas" })).toBeVisible();
  await expect(page.getByRole("button", { name: /erneut|nochmal|wiederholen/i })).toBeVisible();
  expect(hits).toBeGreaterThan(0);
});
