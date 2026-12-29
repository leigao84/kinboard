import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createOwnFamily, deleteOwnFamilies } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * An ICS or CalDAV calendar goes back only so far here, and a month before that
 * looked like one without events. The calendar says so there, and since when,
 * and in a search that finds nothing past; not in the current month.
 *
 * The calendars are stubbed at the page's own requests, in a family of the
 * spec's own.
 */
test.skip(!process.env.FAMILY_CODE, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial", timeout: 120_000 });
test.use({ serviceWorkers: "block", locale: "en-GB" });

const DEVICE = "claude-short-history";
let prefix = "";
let joinCode = "";
let familyId = "";
test.beforeAll(({}, testInfo) => {
  prefix = `e2e-short-history-${testInfo.project.name}-`;
  ({ joinCode, id: familyId } = createOwnFamily(prefix));
});
test.afterAll(({}, testInfo) => {
  const device = `${DEVICE}-${testInfo.project.name}`;
  execFileSync("docker", ["exec", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c",
    `DELETE FROM devices WHERE hardware_id LIKE 'e2e-${device}%' OR hardware_id LIKE '${device}%'`]);
  if (prefix) deleteOwnFamilies(prefix);
});

const row = (id: number, name: string, extra: Record<string, unknown> = {}) => ({
  id: `c1a0de00-0901-4000-8000-0000000000a${id}`, family_id: familyId, name, color: "#0ea5e9", person_id: null,
  google_calendar_id: null, ics_url: null, ics_etag: null, ics_last_error: null, caldav_url: null, caldav_server_url: null,
  caldav_read_only: false, caldav_last_error: null, is_holidays: false, is_waste_collection: false, sync_enabled: true,
  last_synced_at: "2026-12-01T08:00:00Z", history_from: null, ...extra,
});
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const written = (key: string) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const go = (page: Page, path: string) =>
  expect(() => page.goto(path, { waitUntil: "domcontentloaded" })).toPass({ timeout: 60_000 });

test("a month further back than the calendars go says which ones and why", async ({ page }, testInfo) => {
  let hits = 0;
  await page.route("**/rest/v1/calendars?**", (r) => {
    if (r.request().method() !== "GET") return r.continue();
    hits++;
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([
      row(1, "Family"),
      row(2, "Grundschule am Park", { ics_url: "https://ics.invalid/school.ics", is_holidays: true, history_from: day(400) }),
      row(3, "Nextcloud", { caldav_url: "https://dav.invalid/cal/", caldav_read_only: true, history_from: day(40) }),
    ]) });
  });
  await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
  const note = page.locator("[data-calendar-page] [data-history-note]");
  const said = (calendars: string) => new RegExp(`^Events are missing further back: ${calendars}\\. Older ones are in the original calendar\\.$`);
  const school = `Grundschule am Park starts on (${written(day(400))}|\\w+ \\d+, \\d+)`;
  const nextcloud = `Nextcloud starts on (${written(day(40))}|\\w+ \\d+, \\d+)`;

  await go(page, "/calendar");
  await expect(page.getByRole("button", { name: "Today" })).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => hits).toBeGreaterThan(0);
  // The app loads the page once more shortly after the first load, which would close the search.
  await page.waitForTimeout(4000);
  await expect(page.getByRole("button", { name: "Today" })).toBeVisible({ timeout: 60_000 });
  await expect(note).toHaveCount(0);
  await page.getByRole("button", { name: "Search events" }).click();
  await page.getByRole("searchbox").fill("dentist");
  await expect(page.locator("[data-search-results]")).toContainText("No events found", { timeout: 60_000 });
  await expect(note).toHaveText(said(`${school}, ${nextcloud}`));
  await page.getByRole("button", { name: "Close search" }).click();
  await expect(note).toHaveCount(0);

  for (const _ of [1, 2]) await page.getByRole("button", { name: "Previous" }).click();
  await expect(note, "only the one that begins later").toHaveText(said(nextcloud));
  for (const [width, height] of [[390, 844], [1080, 1920], [1366, 768]]) {
    await page.setViewportSize({ width, height });
    await expect(note).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    if (process.env.SHOTS) {
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${process.env.SHOTS}/${testInfo.project.name}-calendar-${width}.png` });
    }
  }

  // The settings pages of the three kinds share one list.
  for (const [path, name] of [["ics", "Grundschule am Park"], ["caldav", "Nextcloud"], ["local-calendars", "Family"]]) {
    await go(page, `/settings/${path}`);
    await expect(page.getByRole("button", { name: `Edit ${name}` })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: new RegExp(`^(Delete|Remove) ${name}$`) })).toBeVisible();
    if (process.env.SHOTS) {
      for (const [width, height] of [[390, 844], [1080, 1920]]) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(600);
        await page.screenshot({ path: `${process.env.SHOTS}/${testInfo.project.name}-${path}-${width}.png` });
      }
    }
    await page.getByRole("button", { name: `Edit ${name}` }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  }
});
