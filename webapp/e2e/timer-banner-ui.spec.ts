import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * A timer that has run out is on every page, with the button that stops it,
 * also on a screen nobody has touched since it loaded (no tone can sound
 * there) and over an open dialog, which stays open. The page below it makes
 * room: nothing of it is covered.
 */
test.skip(!process.env.FAMILY_CODE, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial" });
test.use({ serviceWorkers: "block" });
test.setTimeout(150_000);

const psql = (sql: string): string =>
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", sql], {
    encoding: "utf8",
  }).trim();

let family: OwnFamily;
let prefix = "";
let recipe = "";
test.beforeAll(async ({}, testInfo) => {
  prefix = `e2e-timer-banner-${testInfo.project.name}-`;
  family = createOwnFamily(prefix);
  recipe = psql(`INSERT INTO recipes (family_id, title, servings) VALUES ('${family.id}', 'Nudeln', 2) RETURNING id`).split("\n")[0];
  psql(`INSERT INTO recipe_ingredients (recipe_id, name, quantity, unit) VALUES ('${recipe}', 'Nudeln', 250, 'g')`);
});
test.beforeEach(() => void psql(`DELETE FROM timers WHERE family_id = '${family.id}'`));
test.afterAll(() => {
  if (prefix) deleteOwnFamilies(prefix);
});

/** A timer of `seconds`, started `ago` seconds ago. */
const timer = (label: string, seconds: number, ago: number) =>
  psql(`INSERT INTO timers (family_id, label, duration_seconds, started_at)
    VALUES ('${family.id}', '${label}', ${seconds}, now() - interval '${ago} seconds') RETURNING id`).split("\n")[0];
const open = async (page: Page, path: string) => {
  await establishSession(page, family.joinCode, `e2e timer banner ${test.info().project.name}`);
  // WebKit: the app's own move off the session page can land on top of this
  // goto ("interrupted by another navigation"); once more after it settles.
  try {
    await page.goto(path, { waitUntil: "domcontentloaded" });
  } catch (error) {
    if (!String(error).includes("interrupted by another navigation")) throw error;
    await page.waitForTimeout(2500);
    await page.goto(path, { waitUntil: "domcontentloaded" });
  }
  await expect(page.locator("main#main-content")).toBeVisible({ timeout: 90_000 });
};

test("on a recipe: shown when the timer runs out, above the page, and one tap stops it", async ({ page }) => {
  const id = timer("Nudeln", 45, 0);
  await open(page, `/recipes/${recipe}`);
  const banner = page.getByTestId("timer-banner");
  await expect(banner).toBeVisible({ timeout: 60_000 });
  await expect(banner).toHaveAttribute("role", "alert");
  await expect(banner).toContainText("Time's up");
  await expect(banner).toContainText("Nudeln");

  const [bar, main] = [(await banner.boundingBox())!, (await page.locator("main#main-content").boundingBox())!];
  expect(main.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  expect(bar.height).toBeLessThan(80);
  const button = banner.getByRole("button", { name: "Dismiss" });
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // Still at the top when the page is scrolled.
  await page.evaluate(() => window.scrollTo(0, 400));
  await expect(button).toBeInViewport();

  await button.click();
  await expect(banner).toHaveCount(0, { timeout: 15_000 });
  expect(psql(`SELECT dismissed_at IS NOT NULL FROM timers WHERE id = '${id}'`)).toBe("t");
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--safety-banner-h"))).toBe("");
});

test("over an open sheet: stops the timer and leaves the sheet open", async ({ page }) => {
  timer("Eier", 60, 90);
  timer("gestern", 60, 86_400);
  await open(page, `/recipes/${recipe}`);
  const banner = page.getByTestId("timer-banner");
  await expect(banner).toBeVisible({ timeout: 30_000 });
  // Yesterday's, which nobody answered, is on Home only.
  await expect(banner.getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: /list/i }).first().click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  // By position: a real tap goes to what is on top.
  const box = (await banner.locator("button").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(banner).toHaveCount(0, { timeout: 15_000 });
  await expect(sheet).toBeVisible();
});

test("a stop that fails says so and keeps the line", async ({ page }) => {
  timer("Reis", 60, 90);
  let hits = 0;
  await page.route("**/api/timers/*", (route) => {
    hits++;
    return route.fulfill({ status: 500, body: "{}" });
  });
  await open(page, "/todos");
  const banner = page.getByTestId("timer-banner");
  await banner.getByRole("button", { name: "Dismiss" }).click({ timeout: 30_000 });
  await expect(page.getByText("Could not stop that timer")).toBeVisible();
  await expect(banner).toBeVisible();
  expect(hits).toBeGreaterThan(0);
});
