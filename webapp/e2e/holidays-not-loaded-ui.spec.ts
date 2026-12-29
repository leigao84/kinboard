import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createOwnFamily, deleteOwnFamilies } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * The holiday rules of the family's country come after the page. When they
 * do not come, the calendar and the holiday settings say so instead of
 * showing no holidays, and the holidays follow once the file loads.
 *
 * In a family of the spec's own, in Germany.
 */
test.skip(!process.env.FAMILY_CODE, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.use({ serviceWorkers: "block", locale: "en-GB" });

const DEVICE = "claude-holidays-not-loaded";
const psql = (sql: string) =>
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8" }).trim();
let prefix = "";
let joinCode = "";
test.beforeAll(({}, testInfo) => {
  prefix = `e2e-holidays-not-loaded-${testInfo.project.name}-`;
  const family = createOwnFamily(prefix);
  joinCode = family.joinCode;
  psql(`INSERT INTO settings (family_id, key, value) VALUES
      ('${family.id}', 'holiday_region', '{"code":"DE-NI","chosen":true}'), ('${family.id}', 'calendar_display', '{"showHolidays":true}')
    ON CONFLICT (family_id, key) DO UPDATE SET value = excluded.value`);
});
test.afterAll(({}, testInfo) => {
  const device = `${DEVICE}-${testInfo.project.name}`;
  psql(`DELETE FROM devices WHERE hardware_id LIKE 'e2e-${device}%' OR hardware_id LIKE '${device}%'`);
  if (prefix) deleteOwnFamilies(prefix);
});

test("a country's rules that do not load are said, not shown as no holidays", async ({ page }, testInfo) => {
  let offline = true;
  let refused = 0;
  // The file is told by what is in it: a production build names it by a hash.
  await page.route("**/_next/static/**/*.js*", async (route) => {
    const response = await route.fetch();
    if (!offline || !(await response.text()).includes("Weiberfastnacht")) return route.fulfill({ response });
    refused++;
    return route.abort();
  });
  // Else the page takes a file that is missing on a server that answers for an update, and loads itself again.
  await page.route("**/manifest.json", (route) => (offline ? route.abort() : route.continue()));
  await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
  const note = page.getByText("The public holidays could not be loaded. Trying again shortly.");
  const shots = async (name: string) => {
    if (!process.env.SHOTS) return;
    for (const scheme of ["light", "dark"] as const) {
      await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), scheme === "dark");
      for (const [width, height] of [[390, 844], [1080, 1920], [1920, 1080]]) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(700);
        await page.screenshot({ path: `${process.env.SHOTS}/${testInfo.project.name}-${name}-${width}-${scheme}.png` });
      }
    }
  };

  for (const [path, name] of [["/calendar", "kalender"], ["/settings/holidays", "einstellung"]]) {
    offline = true;
    refused = 0;
    await expect(() => page.goto(path, { waitUntil: "domcontentloaded" })).toPass({ timeout: 60_000 });
    await expect(note).toBeVisible({ timeout: 60_000 });
    expect(refused).toBeGreaterThan(0);
    // The app replaces the address once shortly after a load.
    await page.waitForTimeout(3_000);
    await expect(note).toBeVisible({ timeout: 60_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await shots(name);
    offline = false;
    await expect(note).toHaveCount(0, { timeout: 60_000 });
    if (name === "einstellung") await expect(page.getByTestId("holiday-preview")).toBeVisible();
  }
});
