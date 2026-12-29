import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/*
  Cooking from a recipe on a wall screen, against the live stack:

  - The recipe stays up while somebody cooks from it: no screensaver, no walk
    back to Home. The same recipe merely left open still goes both ways, and
    a cooking view left alone for hours does too.
  - Losing the connection for a moment does not take the recipe away;
    somebody deleting it on another screen does.
  - Cooking started from a planned meal shows the planned servings, also when
    the recipe was already on the go for another number.
*/
const FAMILY_CODE = process.env.FAMILY_CODE ?? "";
const DEVICE = "claude-cooking";
const MINUTE = 60_000;

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", sql],
    { encoding: "utf8" },
  ).trim();
}

test.describe("cooking mode", () => {
  test.skip(!FAMILY_CODE, "FAMILY_CODE is needed for a recipe and a planned meal");
  test.setTimeout(150_000);
  test.use({ serviceWorkers: "block", locale: "en-US", viewport: { width: 1280, height: 800 }, isMobile: false });

  let title = "";
  let recipeId = "";

  test.beforeEach(async ({ page }) => {
    title = `claude-cook ${test.info().project.name} ${Date.now()}`;
    recipeId = psql(`INSERT INTO recipes (family_id, title, servings, instructions)
      SELECT id, '${title}', 4, '[{"step":1,"text":"Knead"},{"step":2,"text":"Bake"}]' FROM families WHERE join_code = '${FAMILY_CODE}'
      RETURNING id`).split("\n")[0];
    // A development server reloads a page whose code it is still compiling,
    // in the middle of a test. A built one has no such socket.
    await page.routeWebSocket(/webpack-hmr/, () => {});
    await establishSession(page, FAMILY_CODE, DEVICE);
  });

  test.afterEach(() => {
    // Hard deletes: the soft-delete trigger would leave them in the bin.
    psql(`BEGIN; SET LOCAL kinboard.hard_delete = 'on';
      DELETE FROM meal_plan_entries WHERE recipe_id = '${recipeId}';
      DELETE FROM recipes WHERE id = '${recipeId}'; COMMIT;`);
    psql(`UPDATE devices SET is_kiosk = false WHERE hardware_id = 'e2e-${DEVICE}'`);
  });

  test("a wall screen keeps the recipe while somebody cooks, and lets a forgotten one go", async ({ page }) => {
    psql(`UPDATE devices SET is_kiosk = true WHERE hardware_id = 'e2e-${DEVICE}'`);
    const saver = page.locator("html[data-screensaver]");
    const kiosk = page.locator("html[data-kiosk]");
    // A finished timer somebody left in this family holds the screensaver too.
    let timersAsked = 0;
    await page.route("**/api/timers?*", (route) => {
      timersAsked++;
      return route.fulfill({ json: { timers: [] } });
    });
    await page.clock.install();

    await page.goto(`/recipes/${recipeId}`, { waitUntil: "domcontentloaded" });
    const start = page.getByRole("button", { name: "Cook", exact: true });
    await expect(start).toBeVisible({ timeout: 60_000 });
    await expect(kiosk).toHaveCount(1, { timeout: 30_000 });

    // Only open: the screensaver comes, as on any page.
    await page.clock.fastForward(5 * MINUTE);
    await expect(saver).toHaveCount(1);
    expect(timersAsked).toBeGreaterThan(0);
    await page.keyboard.press("Shift");
    await expect(saver).toHaveCount(0);

    await start.click();
    const cooking = page.locator("[data-cooking]");
    await expect(cooking).toBeVisible();
    for (let i = 0; i < 3; i++) await page.clock.fastForward(5 * MINUTE);
    await page.clock.runFor(1_000);
    await expect(saver).toHaveCount(0);
    await expect(cooking).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(`/recipes/${recipeId}`);

    // Nobody for hours: the screen goes idle, then back to Home.
    await page.clock.fastForward(3 * 60 * MINUTE);
    await expect(saver).toHaveCount(1);
    await page.clock.fastForward(11 * MINUTE);
    await expect(page).toHaveURL(/\/$/, { timeout: 30_000 });
  });

  test("a reload that fails in the background leaves the recipe on screen", async ({ page }) => {
    await page.clock.install();
    await page.goto(`/recipes/${recipeId}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Cook", exact: true }).click({ timeout: 60_000 });
    const cooking = page.locator("[data-cooking]");
    await expect(cooking).toBeVisible();

    let refused = 0;
    await page.route(`**/rest/v1/recipes?*${recipeId}*`, (route) => {
      refused++;
      return route.abort();
    });
    // Older than a minute, and looked at again: it is read once more, and
    // again after each failure until the page gives up.
    await page.clock.fastForward(2 * MINUTE);
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await expect.poll(() => refused, { timeout: 30_000 }).toBeGreaterThan(0);
    let before = -1;
    while (before !== refused) {
      before = refused;
      for (let i = 0; i < 4; i++) {
        await page.clock.runFor(10_000);
        await page.waitForTimeout(250);
      }
    }
    await expect(cooking.getByText("Knead")).toBeVisible();
  });

  test("a recipe deleted on another screen leaves this one", async ({ page }) => {
    const live = page.waitForResponse((r) => r.url().includes("/api/realtime"), { timeout: 60_000 });
    await page.goto(`/recipes/${recipeId}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Cook", exact: true }).click({ timeout: 60_000 });
    await expect(page.locator("[data-cooking]")).toBeVisible();
    await live;

    // The ordinary delete: into the recycle bin, announced to every screen.
    psql(`DELETE FROM recipes WHERE id = '${recipeId}'`);
    expect(psql(`SELECT deleted_at IS NOT NULL FROM recipes WHERE id = '${recipeId}'`)).toBe("t");
    await expect(page.getByText("Recipe not found")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-cooking]")).toHaveCount(0);
  });

  test("a recipe deleted here goes to the list, not past a \"not found\"", async ({ page }) => {
    await page.goto(`/recipes/${recipeId}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Delete", exact: true }).click({ timeout: 60_000 });
    // The list takes its time, so the recipe is read again before it shows.
    await page.route((url) => url.pathname === "/recipes", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      await route.continue();
    });
    await page.evaluate(() => {
      const seen = window as unknown as { notFound?: boolean };
      new MutationObserver(() => {
        if (document.body.innerText.includes("Recipe not found")) seen.notFound = true;
      }).observe(document.body, { childList: true, subtree: true });
    });
    const again = page.waitForResponse((r) => r.url().includes("/rest/v1/recipes?") && r.url().includes(recipeId) && r.request().method() === "GET");
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
    await again;
    await expect(page).toHaveURL(/\/recipes$/, { timeout: 60_000 });
    expect(await page.evaluate(() => (window as unknown as { notFound?: boolean }).notFound ?? false)).toBe(false);
  });

  test("a meal planned for six cooks for six, whatever was on the go", async ({ page }) => {
    // The family's day, not UTC's current_date: the page shows its week.
    const entry = psql(`WITH plan AS (INSERT INTO meal_plans (family_id, week_start)
        SELECT id, public.family_today(id) FROM families WHERE join_code = '${FAMILY_CODE}'
        ON CONFLICT (family_id, week_start) DO UPDATE SET week_start = EXCLUDED.week_start RETURNING id, family_id)
      INSERT INTO meal_plan_entries (meal_plan_id, date, meal_type, recipe_id, servings)
      SELECT id, public.family_today(family_id), 'dinner', '${recipeId}', 6 FROM plan RETURNING id`).split("\n")[0];

    await page.goto(`/recipes/${recipeId}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Cook", exact: true }).click({ timeout: 60_000 });
    const cooking = page.locator("[data-cooking]");
    await expect(cooking.getByText("4 servings")).toBeVisible();
    await cooking.getByRole("button", { name: "Increase servings" }).click();
    await expect(cooking.getByText("5 servings")).toBeVisible();

    await page.goto("/meals", { waitUntil: "domcontentloaded" });
    await page.locator(`[data-meal-card="${entry}"] [data-meal-open]`).first().click({ timeout: 60_000 });
    await page.getByTestId("meal-sheet").getByRole("button", { name: "Cook", exact: true }).click();
    await expect(cooking.getByText("6 servings")).toBeVisible({ timeout: 60_000 });
  });
});
