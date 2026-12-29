import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createOwnFamily, deleteOwnFamilies } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * "Looks like a holiday" and "no school" are two switches on a calendar, for
 * a feed and for a Google calendar. A calendar from before the second one
 * shows both on, and turning one off leaves the other. A feed is added and
 * changed through the server, address included.
 *
 * In a family of the spec's own. Google's routes are stubbed.
 */
const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial", timeout: 120_000 });
test.use({ serviceWorkers: "block", locale: "en-GB" });

const DEVICE = "claude-holiday-switches";
let prefix = "";
let family = { id: "", joinCode: "" };

const psql = (sql: string) =>
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8" }).trim();
const flags = (name: string) =>
  psql(`SELECT is_holidays, coalesce(closes_school::text, 'null') FROM calendars WHERE family_id = '${family.id}' AND name = '${name}'`);

test.beforeAll(async ({}, testInfo) => {
  prefix = `e2e-holiday-switches-${testInfo.project.name}-`;
  family = createOwnFamily(prefix);
  psql(`INSERT INTO calendars (family_id, name, color, ics_url, is_holidays) VALUES ('${family.id}', 'claude-Schule', '#22c55e', 'https://ics.invalid/school.ics', true);
    INSERT INTO calendars (family_id, name, color, google_calendar_id, is_holidays) VALUES ('${family.id}', 'claude-Feiertage', '#0ea5e9', 'days@g', true);`);
});
test.afterAll(({}, testInfo) => {
  const device = `${DEVICE}-${testInfo.project.name}`;
  psql(`DELETE FROM devices WHERE hardware_id LIKE 'e2e-${device}%' OR hardware_id LIKE '${device}%'`);
  if (prefix) deleteOwnFamilies(prefix);
});

async function open(page: Page, path: string) {
  await establishSession(page, family.joinCode, `${DEVICE}-${test.info().project.name}`);
  const base = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "en", url: base }]);
  await page.goto(path, { waitUntil: "domcontentloaded" });
  // The app replaces the URL once after a load; a click before that is lost.
  await page.waitForTimeout(2_500);
}

test("a feed: both on from before, one turned off, and the address changed and added by the server", async ({ page }) => {
  await open(page, "/settings/ics");
  const row = page.locator("li, [data-calendar-source], .p-4").filter({ hasText: "claude-Schule" }).last();
  await expect(row).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Edit/ }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("switch", { name: "Holidays calendar" })).toBeChecked();
  await expect(dialog.getByRole("switch", { name: "No school on its days" })).toBeChecked();
  await dialog.getByRole("switch", { name: "No school on its days" }).click();
  await page.screenshot({ path: test.info().outputPath("feed-switches.png") });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => flags("claude-Schule")).toBe("t|false");

  await page.getByRole("button", { name: /Edit/ }).first().click();
  await dialog.locator("#ics-url").fill("https://me:claude-secret@ics.invalid/a.ics");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByText(/user name/i).last()).toBeVisible();
  await dialog.locator("#ics-url").fill("https://ics.invalid/other.ics");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => psql(`SELECT ics_url FROM calendars WHERE family_id = '${family.id}' AND name = 'claude-Schule'`)).toBe("https://ics.invalid/other.ics");

  await page.getByRole("button", { name: /Add/ }).first().click();
  await dialog.locator("#ics-name").fill("claude-Neu");
  await dialog.locator("#ics-url").fill("https://ics.invalid/new.ics");
  await dialog.getByRole("switch", { name: "No school on its days" }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => flags("claude-Neu")).toBe("f|true");
  await page.screenshot({ path: test.info().outputPath("feeds.png") });
});

test("a Google calendar: looking like a holiday off, still no school", async ({ page }) => {
  const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  await page.route(/\/api\/settings\?.*key=google_calendar/, (r) =>
    r.fulfill(json({ value: { access_token: "stored", email: "familie@example.test", auto_sync: true, enabled_calendars: ["days@g"], last_sync: new Date().toISOString() } })));
  await page.route("**/api/google/calendars**", (r) =>
    r.fulfill(json({ calendars: [{ id: "days@g", name: "claude-Feiertage", color: "#0ea5e9", primary: false, accessRole: "reader" }] })));
  await open(page, "/settings/google");
  const looks = page.getByRole("button", { name: /look like holidays/ });
  const school = page.getByRole("button", { name: /days without school/ });
  await expect(looks).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
  await expect(school).toHaveAttribute("aria-pressed", "true");
  await looks.click();
  await expect(looks).toHaveAttribute("aria-pressed", "false");
  await expect(school).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => flags("claude-Feiertage")).toBe("f|true");
  await school.click();
  await expect.poll(() => flags("claude-Feiertage")).toBe("f|false");
  await looks.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("google-switches.png") });
  const width = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(width[0]).toBeLessThanOrEqual(width[1]);
});
