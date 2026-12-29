import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "child_process";
import { randomBytes } from "crypto";
import { mkdirSync } from "fs";
import { join } from "path";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * A and B weeks and lessons that are different on one day, on the screens
 * (#911), for a throwaway family with one child, claude-Mira:
 *
 *   - two taps on the timetable page cancel a lesson for that day; the page,
 *     Home and the bag follow, school starts later, and the regular timetable
 *     in the database is the one it was;
 *   - a substitute with a note, back to usual, and an extra lesson;
 *   - "every week" goes to that very lesson in Settings;
 *   - A and B weeks are switched on for the child, one week is edited without
 *     the other, the next week shows the other one, and the two can be swapped.
 *
 * SHOTS=<folder> keeps a picture of each step. Needs FAMILY_CODE (a running stack).
 */
test.skip(!process.env.FAMILY_CODE, "Set FAMILY_CODE for the local stack");
test.use({ serviceWorkers: "block", timezoneId: "Europe/Berlin" });
test.describe.configure({ mode: "serial", timeout: 150_000 });

let P = "";
const DEVICE = () => `claude-lessons-${P.split("-").at(-2)}-`;
let familyId = "";
let joinCode = "";
let mira = "";

function psql(sql: string, user = "postgres"): string {
  return execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", user, "-d", "postgres", "-tA", "-q", "-c", sql], {
    encoding: "utf8",
  }).trim();
}

const slots = [
  { period: 1, start: "08:00", end: "08:45", subject: "Deutsch", room: "A12" },
  { period: 2, start: "08:50", end: "09:35", subject: "Sport", room: "Halle" },
  { period: 3, start: "09:50", end: "10:35", subject: "Mathe", room: "A12" },
];
const stored = () => psql(`SELECT md5(string_agg(day_of_week || time_slots::text, '|' ORDER BY day_of_week)) FROM schedules WHERE family_id = '${familyId}'`);
const changes = () =>
  psql(`SELECT coalesce(string_agg(concat_ws(' ', day, period, CASE WHEN cancelled THEN 'cancelled' END, subject, room, note), ', ' ORDER BY day, period), '')
          FROM schedule_changes WHERE family_id = '${familyId}'`);

function purge() {
  const stale = psql(`SELECT string_agg(id::text, ',') FROM families WHERE name LIKE '${P}%'`);
  for (const id of stale.split(",").filter(Boolean)) {
    psql(`SET kinboard.hard_delete = 'on'; DELETE FROM subjects WHERE family_id = '${id}'`);
    psql(`SET kinboard.hard_delete = 'on'; DELETE FROM people WHERE family_id = '${id}'`);
    psql(`DELETE FROM families WHERE id = '${id}'`, "supabase_admin");
  }
  psql(`DELETE FROM devices WHERE hardware_id LIKE 'e2e-${DEVICE()}%'`);
}

test.beforeAll(({}, testInfo) => {
  P = `e2e-claude-lessons-${testInfo.project.name}-`;
  purge();
  joinCode = `LC${randomBytes(4).toString("hex").toUpperCase()}`;
  familyId = psql(`INSERT INTO families (name, join_code, setup_completed) VALUES ('${P}family', '${joinCode}', true) RETURNING id`);
  for (const [key, value] of Object.entries({
    holiday_region: { code: "DE-NI", chosen: true },
    school_holiday_sync: { enabled: false, region: null, group: null, pending: null, last_success_at: null, last_error_at: null, last_error: null },
    locale: "de",
    timezone: "Europe/Berlin",
  })) {
    psql(`INSERT INTO settings (family_id, key, value) VALUES ('${familyId}', '${key}', '${JSON.stringify(value)}'::jsonb)
          ON CONFLICT (family_id, key) DO UPDATE SET value = EXCLUDED.value`);
  }
  mira = psql(`INSERT INTO people (family_id, name, color, is_child) VALUES ('${familyId}', 'claude-Mira', '#a855f7', true) RETURNING id`);
  for (let dow = 1; dow <= 5; dow++) {
    psql(`INSERT INTO schedules (family_id, person_id, day_of_week, time_slots) VALUES ('${familyId}', '${mira}', ${dow}, '${JSON.stringify(slots)}'::jsonb)`);
  }
  psql(`INSERT INTO subjects (family_id, name, color, icon) VALUES
    ('${familyId}', 'Sport', '#22c55e', 'Dumbbell'), ('${familyId}', 'Mathe', '#3b82f6', 'Calculator'),
    ('${familyId}', 'Deutsch', '#ef4444', 'BookOpen'), ('${familyId}', 'Kunst', '#ec4899', 'Palette')`);
});

test.afterAll(() => {
  if (!familyId) return;
  purge();
  expect(psql(`SELECT count(*) FROM families WHERE name LIKE '${P}%'`)).toBe("0");
});

const SHOTS = process.env.SHOTS;
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const [size, width, height] of [["phone", 390, 844], ["kitchen", 1080, 1920], ["wide", 1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(SHOTS, `${name}-${size}-${test.info().project.name}.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

// Tuesday 8 December 2026, a school day in Lower Saxony.
const TUE = "2026-12-08";
async function open(page: Page, path = "/schedule", at = `${TUE}T07:30:00+01:00`) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const base = test.info().project.use.baseURL ?? process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";
  await establishSession(page, joinCode, `${DEVICE()}screen`);
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "de", url: base }]);
  // A second page under the fixed clock would stay in the middle of its fade-in.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.setFixedTime(new Date(at));
  await page.goto(path, { waitUntil: "domcontentloaded" });
}
const lesson = (page: Page, day: string, period: number) => page.locator(`[data-lesson="${day}|${period}"]:visible`);
const dialog = (page: Page) => page.getByTestId("lesson-day-dialog");
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test("two taps cancel a lesson for that day only, and school starts later", async ({ page }) => {
  const before = stored();
  await open(page);
  await expect(page.getByText("Erster Unterricht um 08:00")).toBeVisible({ timeout: 90_000 });
  await lesson(page, TUE, 1).click();
  await shot(page, "1-dialog");
  await dialog(page).getByRole("button", { name: "Fällt aus" }).click();
  await expect(dialog(page)).toHaveCount(0);

  await expect(lesson(page, TUE, 1).locator("s")).toHaveText("Deutsch");
  await expect(lesson(page, TUE, 1)).toContainText("Fällt aus");
  await expect(lesson(page, "2026-12-09", 1).locator("s")).toHaveCount(0);
  await expect(page.getByText("Erster Unterricht um 08:50")).toBeVisible();
  await expect(page.locator("[data-focus-day]").locator('[data-lesson-change="cancelled"]')).toBeVisible();
  expect(changes()).toBe(`${TUE} 1 cancelled`);
  expect(stored()).toBe(before);
  await shot(page, "2-cancelled");
  for (const width of [390, 1080]) {
    await page.setViewportSize({ width, height: 1920 });
    expect(await fits(page), `the page scrolls sideways at ${width}`).toBe(true);
  }
});

test("Home shows the next lesson that takes place, and what is cancelled", async ({ page }) => {
  await open(page, "/");
  const cancelled = page.locator("[data-lessons-cancelled]").first();
  await expect(cancelled).toContainText("Deutsch", { timeout: 90_000 });
  await expect(cancelled.locator("s")).toHaveText("Deutsch");
  await shot(page, "3-home");
});

test("a substitute with a note, and back to usual", async ({ page }) => {
  await open(page);
  await lesson(page, TUE, 2).click({ timeout: 90_000 });
  await dialog(page).getByLabel("Fach").click();
  await page.getByRole("option", { name: "Kunst" }).click();
  await dialog(page).getByLabel("Notiz").fill("Bitte Pinsel");
  await dialog(page).getByRole("button", { name: "Speichern" }).click();
  await expect(lesson(page, TUE, 2)).toContainText("Statt Sport");
  await expect(lesson(page, TUE, 2)).toContainText("Bitte Pinsel");
  // No sports things in the bag for a lesson that is art today.
  await expect(page.locator("[data-focus-day]")).not.toContainText("Turnschuhe");
  await shot(page, "4-substitute");

  await lesson(page, TUE, 2).click();
  await dialog(page).getByRole("button", { name: "Wieder wie immer" }).click();
  await expect(lesson(page, TUE, 2)).toContainText("Sport");
  await expect(lesson(page, TUE, 2).locator("[data-lesson-change]")).toHaveCount(0);
  await lesson(page, TUE, 1).click();
  await dialog(page).getByRole("button", { name: "Findet doch statt" }).click();
  await expect(lesson(page, TUE, 1).locator("s")).toHaveCount(0);
  expect(changes()).toBe("");
});

test("an extra lesson next week", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Eine Woche weiter" }).click({ timeout: 90_000 });
  await expect(page.locator("#week-title")).toHaveText("Nächste Woche");
  await page.getByRole("button", { name: "Zusätzliche Stunde" }).click();
  await dialog(page).getByLabel("Fach").click();
  await page.getByRole("option", { name: "Kunst" }).click();
  await shot(page, "5-extra");
  await dialog(page).getByRole("button", { name: "Speichern" }).click();
  await expect(lesson(page, "2026-12-14", 4)).toContainText("Zusätzlich");
  expect(changes()).toBe("2026-12-14 4 Kunst");
});

test("every week: that lesson in Settings", async ({ page }) => {
  await open(page);
  await lesson(page, TUE, 3).click({ timeout: 90_000 });
  await dialog(page).getByRole("radio", { name: "Jede Woche" }).click();
  await dialog(page).getByRole("link", { name: "Stundenplan ändern" }).click();
  await expect(page.getByRole("dialog")).toContainText("Dienstag, 3. Stunde", { timeout: 90_000 });
  await expect(page.locator("#slot-subject")).toContainText("Mathe");
});

test("A and B weeks: two timetables, the next week the other one, and a swap", async ({ page }) => {
  await open(page, `/settings/schedule?child=${mira}`);
  const weeks = page.locator("[data-ab-weeks]");
  await expect(weeks).toHaveAttribute("data-ab-weeks", "off", { timeout: 90_000 });
  await page.getByRole("switch", { name: "A- und B-Wochen" }).click();
  await expect(weeks).toHaveAttribute("data-ab-weeks", "A");
  expect(psql(`SELECT schedule_week_a FROM people WHERE id = '${mira}'`)).toBe("2026-12-07");

  // Tuesday's Mathe goes from the B week; the A week keeps it.
  await page.getByTestId("ab-editing").getByRole("radio", { name: "Woche B" }).click();
  await shot(page, "6-settings");
  await page.locator('[data-period-row="3"] td').nth(2).getByRole("button").click();
  await page.getByRole("button", { name: "Stunde löschen" }).click();
  const subjectsOf = (column: string) =>
    psql(`SELECT string_agg(s ->> 'subject', ',' ORDER BY (s ->> 'period')::int) FROM schedules, jsonb_array_elements(${column}) s WHERE person_id = '${mira}' AND day_of_week = 2`);
  await expect.poll(() => subjectsOf("time_slots_b")).toBe("Deutsch,Sport");
  expect(subjectsOf("time_slots")).toBe("Deutsch,Sport,Mathe");

  await open(page);
  const week = page.locator("[data-school-week]");
  await expect(week).toHaveText("Woche A", { timeout: 90_000 });
  await expect(lesson(page, TUE, 3)).toContainText("Mathe");
  await page.getByRole("button", { name: "Eine Woche weiter" }).click();
  await expect(week).toHaveText("Woche B");
  await expect(lesson(page, "2026-12-15", 2)).toContainText("Sport");
  await expect(lesson(page, "2026-12-15", 3)).toHaveCount(0);
  await shot(page, "7-week-b");

  await open(page, `/settings/schedule?child=${mira}`);
  await page.getByTestId("ab-current").getByRole("radio", { name: "Woche B" }).click({ timeout: 90_000 });
  await expect(weeks).toHaveAttribute("data-ab-weeks", "B");
  await open(page);
  await expect(week).toHaveText("Woche B", { timeout: 90_000 });
  await expect(lesson(page, TUE, 3)).toHaveCount(0);
});
