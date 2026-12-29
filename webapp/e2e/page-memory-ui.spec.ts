import { expect, test, type Page } from "@playwright/test";
import { establishSession } from "./session";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { execFileSync } from "node:child_process";
import { dbContainer } from "./whole-database";

/**
 * Back leads to where one was: the same page, place, search and filters, by
 * the arrow in the app and by the browser's Back alike (lib/page-memory.ts).
 * Only the browser's Back kept the place before, and neither kept a search;
 * from the meal plan into a recipe the arrow led to the recipes.
 */
test.skip(!process.env.FAMILY_CODE, "needs a running stack");
test.use({ locale: "de-DE", serviceWorkers: "block" });

let family: OwnFamily;
let prefix: string;
const sql = (query: string) =>
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", query], { encoding: "utf8" }).trim();

test.beforeAll(({}, info) => {
  prefix = `e2e-page-memory-${info.project.name}-`;
  family = createOwnFamily(prefix);
  sql(`INSERT INTO recipes (family_id, title, created_at) SELECT '${family.id}', 'Rezept ' || lpad(n::text, 2, '0'), now() - n * interval '1 hour' FROM generate_series(1, 60) n`);
  sql(`WITH plan AS (INSERT INTO meal_plans (family_id, week_start) VALUES ('${family.id}', date_trunc('week', now())::date) RETURNING id)
    INSERT INTO meal_plan_entries (meal_plan_id, date, meal_type, recipe_id)
    SELECT plan.id, date_trunc('week', now())::date + 5, 'dinner', (SELECT id FROM recipes WHERE family_id = '${family.id}' AND title = 'Rezept 30') FROM plan`);
});
test.afterAll(() => deleteOwnFamilies(prefix));

async function open(page: Page, path: string) {
  await establishSession(page, family.joinCode, `page-memory-${test.info().project.name}`);
  await expect(async () => {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  }).toPass({ timeout: 90_000 });
  await page.waitForLoadState("load");
  await page.waitForTimeout(1_500);
}

const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY));
const recipe = (page: Page, title: string) => page.locator("main a[data-entry]").filter({ hasText: title });

async function openRecipe(page: Page, title: string): Promise<number> {
  await recipe(page, title).evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(300);
  const y = await scrollY(page);
  await recipe(page, title).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible({ timeout: 60_000 });
  expect(await scrollY(page), "a new page starts at the top").toBeLessThan(5);
  return y;
}

async function openRecipeAtTop(page: Page, title: string) {
  await recipe(page, title).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible({ timeout: 60_000 });
}

const arrow = (page: Page, name: string) => page.locator("main").getByRole("link", { name, exact: true });

for (const way of ["the arrow", "the browser's Back"] as const) {
  test(`${way} leads back to the place in a long list, with the search`, async ({ page }) => {
    test.setTimeout(180_000);
    await open(page, "/recipes");
    await page.getByRole("searchbox").fill("Rezept");
    const y = await openRecipe(page, "Rezept 41");
    expect(y).toBeGreaterThan(300);
    if (way === "the arrow") await arrow(page, "Rezepte").click();
    else await page.goBack();
    await expect(page).toHaveURL(/\/recipes$/);
    await expect(recipe(page, "Rezept 41"), "what had been opened is outlined").toHaveAttribute("data-mark", "back");
    await expect.poll(async () => Math.abs((await scrollY(page)) - y)).toBeLessThanOrEqual(2);
    await expect(page.getByRole("searchbox")).toHaveValue("Rezept");
    await expect(recipe(page, "Rezept 41")).not.toHaveAttribute("data-mark", /./, { timeout: 5_000 });
  });

  test(`${way} finds the place again and again, not only the first time`, async ({ page }) => {
    test.setTimeout(240_000);
    await open(page, "/recipes");
    for (const title of ["Rezept 41", "Rezept 53", "Rezept 29"]) {
      const y = await openRecipe(page, title);
      expect(y).toBeGreaterThan(300);
      if (way === "the arrow") await arrow(page, "Rezepte").click();
      else await page.goBack();
      await expect(page).toHaveURL(/\/recipes$/);
      await expect(recipe(page, title)).toHaveAttribute("data-mark", "back");
      await expect.poll(async () => Math.abs((await scrollY(page)) - y), { message: title }).toBeLessThanOrEqual(2);
      // Well after the putting back has ended, as somebody reading the list would.
      await page.waitForTimeout(600);
      expect(Math.abs((await scrollY(page)) - y), title).toBeLessThanOrEqual(2);
    }
  });
}

test("a day tapped on Home opens the calendar on that day, whatever was left there", async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, "/");
  await page.locator("[data-nav-bar]:visible").locator('a[href="/calendar"]').click();
  await expect(page).toHaveURL(/\/calendar$/, { timeout: 60_000 });
  const forward = page.locator("[data-calendar-toolbar]").getByRole("button", { name: "Weiter" });
  await forward.click({ timeout: 60_000 });
  await forward.click();
  await arrow(page, "Zurück").click();
  await expect(page).toHaveURL(/\/$/, { timeout: 60_000 });
  const day = page.locator('main a[href^="/calendar?date="]').last();
  const date = (await day.getAttribute("href", { timeout: 60_000 }))!.split("=")[1];
  await day.click();
  await expect(page).toHaveURL(new RegExp(`/calendar\\?date=${date}$`), { timeout: 60_000 });
  const words = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
  await expect(page.locator("main")).toContainText(words);
});

/** A notification of this device about the recipes. */
async function notify(page: Page) {
  const cookie = (await page.context().cookies()).find((c) => c.name === "tiedenwerk-family");
  const id = (JSON.parse(decodeURIComponent(cookie?.value ?? "{}")) as { state?: { device?: { id?: string } } }).state?.device?.id;
  expect(id, "the session names this device").toMatch(/^[0-9a-f-]{36}$/);
  sql(`DELETE FROM device_notifications WHERE device_id = '${id}';
    INSERT INTO device_notifications (family_id, device_id, title, body, url) VALUES ('${family.id}', '${id}', 'Neues Rezept', 'Rezept 07', '/recipes')`);
  return id!;
}

test("a page opened from the notifications starts afresh, without the search left there", async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, "/recipes");
  await notify(page);
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(1_500);
  await page.getByRole("searchbox").fill("Rezept 41");
  await openRecipeAtTop(page, "Rezept 41");
  await page.locator("[data-testid=notification-bell]:visible").first().click();
  await page.getByTestId("notification-sheet").getByTestId("notification-row").click();
  await expect(page).toHaveURL(/\/recipes$/, { timeout: 60_000 });
  await expect(page.getByRole("searchbox")).toHaveValue("");
  await expect(recipe(page, "Rezept 07")).toBeVisible();
  await expect(arrow(page, "Zurück")).toHaveAttribute("href", "/");
});

test("the wall screen's notification banner opens its page afresh", async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, "/recipes");
  const device = await notify(page);
  // No night of its own, in which a banner keeps quiet: the test may run at any hour.
  sql(`UPDATE devices SET is_kiosk = true, display_policy = '{"night":"normal"}' WHERE id = '${device}'`);
  try {
    await page.reload({ waitUntil: "load" });
    await page.waitForTimeout(1_500);
    await page.getByRole("searchbox").fill("Rezept 41");
    await arrow(page, "Zurück").click();
    await expect(page).toHaveURL(/\/$/, { timeout: 60_000 });
    await page.getByTestId("notification-banner").getByRole("button").first().click({ timeout: 60_000 });
    await expect(page).toHaveURL(/\/recipes$/);
    await expect(page.getByRole("searchbox")).toHaveValue("");
    await expect(recipe(page, "Rezept 07")).toBeVisible();
  } finally {
    sql(`UPDATE devices SET is_kiosk = false, display_policy = NULL WHERE id = '${device}'`);
  }
});

test("from the meal plan into a recipe, the arrow names the meal plan and leads back to it", async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, "/meals");
  const meal = page.locator("main [data-entry]").filter({ hasText: "Rezept 30" });
  await meal.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(300);
  const y = await scrollY(page);
  await meal.locator("[data-meal-open]").click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('a[href^="/recipes/"]').click();
  await expect(page.getByRole("heading", { name: "Rezept 30", level: 1 })).toBeVisible({ timeout: 60_000 });
  await arrow(page, "Mahlzeiten").click();
  await expect(page).toHaveURL(/\/meals$/);
  await expect(meal).toHaveAttribute("data-mark", "back");
  await expect.poll(async () => Math.abs((await scrollY(page)) - y)).toBeLessThanOrEqual(2);
});

test("opened through the bar, a page starts at the top and its arrow leads Home", async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, "/recipes");
  await page.getByRole("searchbox").fill("Rezept");
  await page.evaluate(() => window.scrollTo(0, 900));
  await page.waitForTimeout(300);
  const bar = page.locator("[data-nav-bar]:visible");
  await bar.locator('a[href="/todos"]').click();
  await expect(page).toHaveURL(/\/todos$/, { timeout: 60_000 });
  await expect(page.locator("main h1")).toBeVisible();
  expect(await scrollY(page)).toBeLessThan(5);
  await expect(arrow(page, "Zurück")).toHaveAttribute("href", "/");
  // …while the browser's Back still finds the recipes where they were.
  await page.goBack();
  await expect.poll(() => scrollY(page), { timeout: 10_000 }).toBeGreaterThan(850);
  await expect(page.getByRole("searchbox")).toHaveValue("Rezept");
  await expect(arrow(page, "Zurück")).toHaveAttribute("href", "/");
});

test("the button back to the vehicles does not make the list lead into the vehicle", async ({ page }) => {
  test.setTimeout(180_000);
  const car = sql(`INSERT INTO vehicles (family_id, vendor, nickname) VALUES ('${family.id}', 'generic-ev', 'Kombi') RETURNING id`);
  await open(page, "/settings/vehicles");
  const toParent = page.locator("main a[data-way-back]").first();
  await expect(toParent).toHaveAttribute("href", /^\/settings(#|$)/, { timeout: 60_000 });
  await page.locator(`main a[href="/settings/vehicles/${car}"]`).click();
  await expect(page.locator("#vehicle-nickname")).toHaveValue("Kombi", { timeout: 60_000 });
  await page.locator('main a[href="/settings/vehicles"]').last().click();
  await expect(page).toHaveURL(/\/settings\/vehicles$/);
  await expect(page.locator(`main a[href="/settings/vehicles/${car}"]:not([data-way-back])`)).toBeVisible();
  await expect(toParent).toHaveAttribute("href", /^\/settings(#|$)/);
});

test("back from the timetable's settings the timetable leads Home, on the child chosen there", async ({ page }) => {
  test.setTimeout(180_000);
  sql(`INSERT INTO people (family_id, name, color, is_child) VALUES ('${family.id}', 'Ada', '#3b82f6', true), ('${family.id}', 'Ben', '#22c55e', true)`);
  await open(page, "/schedule");
  await page.locator('main a[href^="/settings/schedule"]').first().click();
  await expect(page).toHaveURL(/\/settings\/schedule/, { timeout: 60_000 });
  await page.getByRole("radio", { name: "Ben" }).click();
  await page.locator('main a[href^="/schedule?child="]').click();
  await expect(page).toHaveURL(/\/schedule\?child=/);
  await expect(page.getByRole("radio", { name: "Ben" })).toBeChecked();
  await expect(page.locator("main a[data-way-back]").first()).toHaveAttribute("href", "/");
});
