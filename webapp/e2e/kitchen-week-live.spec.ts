import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * Cooking and planning, against the live stack: a recipe is found by what is
 * in it, a time in a step starts a timer beside that step, and the week
 * before is copied into this one's free slots and taken back.
 */
test.skip(!process.env.FAMILY_CODE, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial" });
test.use({ serviceWorkers: "block", locale: "en-US" });
test.setTimeout(150_000);

const psql = (sql: string): string =>
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", sql], {
    encoding: "utf8",
  }).trim();

let family: OwnFamily;
let prefix = "";
let recipe = "";
test.beforeAll(async ({}, testInfo) => {
  prefix = `e2e-kitchen-week-${testInfo.project.name}-`;
  family = createOwnFamily(prefix);
  recipe = psql(`INSERT INTO recipes (family_id, title, servings, instructions) VALUES ('${family.id}', 'Gemüsepfanne', 2,
    '[{"step":1,"text":"Zucchini schneiden"},{"step":2,"text":"20 bis 25 Minuten braten, dann 90 Sekunden ruhen lassen"}]') RETURNING id`).split("\n")[0];
  psql(`INSERT INTO recipe_ingredients (recipe_id, name, quantity, unit) VALUES ('${recipe}', 'Zucchini', 2, NULL)`);
  psql(`INSERT INTO recipes (family_id, title, servings) VALUES ('${family.id}', 'Pfannkuchen', 2)`);
});
test.afterAll(() => {
  if (prefix) deleteOwnFamilies(prefix);
});

const open = async (page: Page, path: string) => {
  await establishSession(page, family.joinCode, `e2e kitchen week ${test.info().project.name}`);
  // WebKit: the app's own moves off the session page can land on top of this goto.
  await expect(async () => {
    await page.goto(path, { waitUntil: "domcontentloaded" });
  }).toPass({ intervals: [2_500], timeout: 60_000 });
  await expect(page.locator("main#main-content")).toBeVisible({ timeout: 90_000 });
};

test("a recipe is found by an ingredient", async ({ page }) => {
  await open(page, "/recipes");
  await expect(page.getByText("Pfannkuchen")).toBeVisible({ timeout: 60_000 });
  await page.getByPlaceholder("Search recipes or ingredients…").fill("zucchini");
  await expect(page.getByText("Pfannkuchen")).toHaveCount(0);
  await expect(page.getByText("Gemüsepfanne")).toBeVisible();
});

test("a time in a step starts a timer there, and stops it again", async ({ page }) => {
  await open(page, `/recipes/${recipe}`);
  await page.getByTestId("start-cooking").click({ timeout: 60_000 });
  const start = page.getByRole("button", { name: "Start a timer: 20 min" });
  await expect(start).toBeVisible();
  await expect(page.getByTestId("step-timer-start")).toHaveCount(2);
  expect((await start.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await start.click();

  const running = page.getByTestId("step-timer-running");
  await expect(running).toContainText(/(20:00|19:\d\d)/, { timeout: 15_000 });
  // Starting it is not ticking the step off.
  await expect(page.getByRole("checkbox", { name: /20 bis 25 Minuten/ })).toHaveAttribute("aria-checked", "false");
  expect(psql(`SELECT label || '|' || duration_seconds FROM timers WHERE family_id = '${family.id}' AND dismissed_at IS NULL`)).toBe("Step 2 · Gemüsepfanne|1200");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(running).toBeVisible({ timeout: 60_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await running.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByTestId("step-timer-start")).toHaveCount(2, { timeout: 15_000 });
});

test("the week before is copied into the free slots, and taken back", async ({ page }) => {
  const plan = (offset: number, type: string, columns: string, values: string) =>
    psql(`WITH plan AS (INSERT INTO meal_plans (family_id, week_start) VALUES ('${family.id}', public.family_today('${family.id}') + ${offset})
        ON CONFLICT (family_id, week_start) DO UPDATE SET week_start = EXCLUDED.week_start RETURNING id, family_id)
      INSERT INTO meal_plan_entries (meal_plan_id, date, meal_type, ${columns})
      SELECT id, public.family_today(family_id) + ${offset}, '${type}', ${values} FROM plan`);
  plan(-7, "dinner", "recipe_id, servings", `'${recipe}', 6`);
  plan(-7, "lunch", "note", "'Reste'");
  plan(0, "lunch", "note", "'Suppe'");
  const today = () =>
    psql(`SELECT string_agg(e.meal_type || ':' || coalesce(e.note, e.servings::text), ',' ORDER BY e.meal_type)
      FROM meal_plan_entries e JOIN meal_plans p ON p.id = e.meal_plan_id
      WHERE p.family_id = '${family.id}' AND e.date = public.family_today(p.family_id) AND e.deleted_at IS NULL`);

  await open(page, "/meals");
  const copy = async () => {
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByTestId("copy-week-before").click();
  };
  await expect(page.getByText("Suppe").first()).toBeVisible({ timeout: 60_000 });
  await copy();
  await expect(page.getByText("1 meal copied from the week before")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Gemüsepfanne").first()).toBeVisible();
  expect(today()).toBe("dinner:6,lunch:Suppe");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(today, { timeout: 15_000 }).toBe("lunch:Suppe");
  await expect(page.locator("[data-meal-card]").filter({ hasText: "Gemüsepfanne" })).toHaveCount(0, { timeout: 15_000 });
});
