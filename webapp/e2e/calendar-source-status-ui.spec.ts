import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createOwnFamily, deleteOwnFamilies } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * A feed that stopped working is said where a family looks: in the settings
 * index, on the calendar page it leads to, and beside the feed with the
 * reason. The first two contradicted each other, a feed never said anything,
 * and the diagnostics called a household without Google "not connected".
 *
 * The calendars are stubbed at the page's own requests, in a family of the
 * spec's own.
 */
const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial", timeout: 120_000 });
test.use({ serviceWorkers: "block", locale: "en-GB" });

const DEVICE = "claude-calendar-source-status";
let prefix = "";
let joinCode = "";
let familyId = "";

test.beforeAll(async ({}, testInfo) => {
  prefix = `e2e-calendar-source-status-${testInfo.project.name}-`;
  ({ joinCode, id: familyId } = createOwnFamily(prefix));
});
test.afterAll(({}, testInfo) => {
  const device = `${DEVICE}-${testInfo.project.name}`;
  execFileSync("docker", ["exec", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c",
    `DELETE FROM devices WHERE hardware_id LIKE 'e2e-${device}%' OR hardware_id LIKE '${device}%'`]);
  if (prefix) deleteOwnFamilies(prefix);
});

const row = (id: number, name: string, extra: Record<string, unknown>) => ({
  id: `c1a0de00-0139-4000-8000-0000000000a${id}`, family_id: familyId, name, color: "#0ea5e9", person_id: null,
  google_calendar_id: null, ics_url: null, ics_etag: null, ics_last_error: null, caldav_url: null, caldav_server_url: null,
  caldav_read_only: false, caldav_last_error: null, is_holidays: false, is_waste_collection: false, sync_enabled: true,
  last_synced_at: "2026-12-01T08:00:00Z", ...extra,
});

async function open(page: Page, project: string, calendars: Record<string, unknown>[]) {
  let hits = 0;
  await page.route("**/rest/v1/calendars?**", (r) => {
    if (r.request().method() !== "GET") return r.continue();
    hits++;
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(calendars) });
  });
  await establishSession(page, joinCode, `${DEVICE}-${project}`);
  return () => hits;
}
// WebKit refuses a goto that meets the app's own navigation after a load.
const go = (page: Page, path: string) =>
  expect(() => page.goto(path, { waitUntil: "domcontentloaded" })).toPass({ timeout: 60_000 });
const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test("a feed that cannot be read is named with its reason, and the pages agree", async ({ page }, testInfo) => {
  const hits = await open(page, testInfo.project.name, [
    row(1, "Grundschule am Park", { ics_url: "https://ics.invalid/school.ics", ics_last_error: "not_found" }),
    row(2, "Verein", { ics_url: "https://ics.invalid/club.ics" }),
    row(3, "Familie", { caldav_url: "https://dav.invalid/cal/", caldav_last_error: "not_saved" }),
  ]);
  await go(page, "/settings");
  await expect(page.locator(`[data-testid="settings-category-attention"][data-attention="error"]`)).toBeVisible({ timeout: 60_000 });

  await go(page, "/settings/calendar");
  const card = (href: string) => page.locator(`#main-content a[href="${href}"]`).first();
  await expect(card("/settings/ics")).toContainText("Not syncing", { timeout: 60_000 });
  await expect(card("/settings/caldav")).toContainText("Not syncing");
  await expect(card("/settings/google")).toContainText("Not connected");
  await noSidewaysScroll(page);
  await page.screenshot({ path: testInfo.outputPath("calendar.png"), fullPage: true });

  await go(page, "/settings/ics");
  await expect(page.locator("[data-sync-error]")).toHaveText("Last sync failed: nothing at that address; the link may have expired.", { timeout: 60_000 });
  await expect(page.locator("[data-sync-error]")).toHaveCount(1);
  await page.route("**/api/calendar/sync-ics", (r) => r.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, processed: 2, succeeded: 1, failed: 1, results: [] }),
  }));
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByText("Not every feed was synced")).toBeVisible();
  await expect(page.getByText("Sync complete")).toHaveCount(0);
  await noSidewaysScroll(page);
  await page.screenshot({ path: testInfo.outputPath("ics.png"), fullPage: true });

  await go(page, "/settings/caldav");
  await expect(page.getByText("Some events could not be saved.")).toBeVisible({ timeout: 60_000 });
  await noSidewaysScroll(page);
  await page.screenshot({ path: testInfo.outputPath("caldav.png"), fullPage: true });
  expect(hits(), "the calendars stub was used").toBeGreaterThan(0);
});

test("a household with only an ICS feed is connected, in the diagnostics too", async ({ page }, testInfo) => {
  await open(page, testInfo.project.name, [row(1, "Schule", { ics_url: "https://ics.invalid/school.ics" })]);
  await go(page, "/settings#about");
  const diagnostics = page.locator("#diagnostics");
  await expect(diagnostics).toBeVisible({ timeout: 60_000 });
  await expect(diagnostics.getByText("Calendar", { exact: true }).locator("xpath=..")).toContainText(/^CalendarConnected/);
});
