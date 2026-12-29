import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/*
  The meal sheet replaced three dialogs: "Mahlzeit hinzufügen" with its
  "oder Notiz" half, "Notiz bearbeiten", and "Umplanen". Two things the old
  flow could not do in one place are pinned here against the live stack:

  - A meal with just a name is planned and edited in the same sheet as a
    recipe meal (it used to be a note in a dialog of its own).
  - The meal type is picked in the sheet: a breakfast is one tap, where it
    used to be "add" (always on dinner) and then "Umplanen".
*/
const FAMILY_CODE = process.env.FAMILY_CODE ?? "";
const PREFIX = "claude-sheet";

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", sql],
    { encoding: "utf8" },
  ).trim();
}

test.describe("the meal sheet", () => {
  test.skip(!FAMILY_CODE, "FAMILY_CODE is needed for the authenticated meal planner");
  // A cold dev server (a test slot on another host) takes most of a minute for the first page.
  test.setTimeout(120_000);

  const written: string[] = [];
  test.afterEach(() => {
    // Hard deletes: the soft-delete trigger would leave them in the bin.
    for (const note of written.splice(0)) {
      psql(`BEGIN; SET LOCAL kinboard.hard_delete = 'on';
        DELETE FROM meal_plan_entries WHERE note LIKE '${note}%' OR recipe_id IN (SELECT id FROM recipes WHERE title LIKE '${note}%');
        DELETE FROM recipes WHERE title LIKE '${note}%'; COMMIT;`);
    }
  });

  const familyId = () => psql(`SELECT id FROM families WHERE join_code = '${FAMILY_CODE}'`);
  /** A recipe of this family: 12 muffins, two ingredients. */
  const muffins = (title: string) =>
    psql(`WITH r AS (INSERT INTO recipes (family_id, title, servings) VALUES ('${familyId()}', '${title}', 12) RETURNING id)
      INSERT INTO recipe_ingredients (recipe_id, name, quantity, unit, sort_order)
      SELECT id, 'Mehl', 300, 'g', 0 FROM r UNION ALL SELECT id, 'Eier', 3, NULL, 1 FROM r RETURNING recipe_id`).split("\n")[0];
  /** A meal on today's lunch, straight into the table. The family's today: current_date is UTC's. */
  const planToday = (columns: string, values: string) =>
    psql(`WITH plan AS (INSERT INTO meal_plans (family_id, week_start) VALUES ('${familyId()}', public.family_today('${familyId()}'))
        ON CONFLICT (family_id, week_start) DO UPDATE SET week_start = EXCLUDED.week_start RETURNING id, family_id)
      INSERT INTO meal_plan_entries (meal_plan_id, date, meal_type, ${columns}) SELECT id, public.family_today(family_id), 'lunch', ${values} FROM plan RETURNING id`).split("\n")[0];

  test.beforeEach(async ({ page }) => {
    // The phone: its floating button adds on today, in the week on screen.
    await page.setViewportSize({ width: 390, height: 844 });
    // The dev server's overlay button sits bottom-left, over the sheet's
    // Delete on a phone; next dev only, as other specs do.
    await page.addInitScript(() => {
      const hide = () => {
        const el = document.createElement("style");
        el.textContent = "nextjs-portal{display:none!important}";
        document.head.appendChild(el);
      };
      if (document.head) hide();
      else document.addEventListener("DOMContentLoaded", hide);
    });
    await establishSession(page, FAMILY_CODE, "Meal Sheet Test");
    await page.goto("/meals", { waitUntil: "domcontentloaded" });
  });

  test("a meal with just a name is planned and renamed in the same sheet", async ({ page }) => {
    const name = `${PREFIX} ${test.info().project.name} ${Date.now()}`;
    written.push(name);

    await page.getByRole("button", { name: "Add meal", exact: true }).last().click();
    const sheet = page.getByRole("dialog", { name: "Plan a meal" });
    await sheet.getByPlaceholder("Search recipes or type a dish").fill(name);
    await sheet.getByRole("button", { name: "Plan", exact: true }).click();
    await expect(sheet).toHaveCount(0, { timeout: 30_000 });

    await page.locator("[data-meal-open]").filter({ hasText: name }).click();
    const edit = page.getByRole("dialog", { name });
    const dish = edit.getByRole("textbox", { name: "Dish" });
    await expect(dish).toHaveValue(name);
    await dish.fill(`${name} renamed`);
    await edit.getByRole("button", { name: "Save" }).click();

    await expect(page.getByText(`${name} renamed`, { exact: true })).toBeVisible({ timeout: 30_000 });
    // Still a meal with just a name: the name is the row's note, no recipe.
    expect(psql(`SELECT count(*) FROM meal_plan_entries WHERE note = '${name} renamed' AND recipe_id IS NULL;`)).toBe("1");
  });

  test("a breakfast is one tap in the sheet, not an add and a move", async ({ page }) => {
    const name = `${PREFIX} breakfast ${test.info().project.name} ${Date.now()}`;
    written.push(name);

    await page.getByRole("button", { name: "Add meal", exact: true }).last().click();
    const sheet = page.getByRole("dialog", { name: "Plan a meal" });
    await sheet.getByRole("radio", { name: "Breakfast" }).click();
    await sheet.getByPlaceholder("Search recipes or type a dish").fill(name);
    await sheet.getByRole("button", { name: "Plan", exact: true }).click();
    await expect(page.getByText(name, { exact: true })).toBeVisible({ timeout: 30_000 });

    expect(psql(`SELECT meal_type FROM meal_plan_entries WHERE note = '${name}';`)).toBe("breakfast");
  });

  test("a 12-muffin recipe is planned as 12 for everyone, and as the head count for some of the family", async ({ page }) => {
    const title = `${PREFIX} Muffins ${test.info().project.name} ${Date.now()}`;
    written.push(title);
    muffins(title);
    await page.reload({ waitUntil: "domcontentloaded" });

    // Everyone (the default): the recipe's 12, shown on the recipe before the tap.
    await page.getByRole("button", { name: "Add meal", exact: true }).last().click();
    let sheet = page.getByRole("dialog", { name: "Plan a meal" });
    await sheet.getByPlaceholder("Search recipes or type a dish").fill(title);
    const row = sheet.getByTestId("meal-recipe-list").getByRole("button", { name: new RegExp(`^${title}`) });
    await expect(row).toContainText("12 servings");
    await row.click();
    await expect(sheet).toHaveCount(0, { timeout: 30_000 });

    // Two members, with at least one other left out. The demo and the
    // development fixture use different names. The first chip is Everyone.
    await page.getByRole("button", { name: "Add meal", exact: true }).last().click();
    sheet = page.getByRole("dialog", { name: "Plan a meal" });
    const chips = sheet.getByRole("group", { name: "For whom" }).getByRole("button");
    await expect(chips.first()).toHaveAccessibleName("Everyone");
    await expect(chips.nth(3), "the test family needs at least three members").toBeVisible();
    await chips.nth(1).click();
    await chips.nth(2).click();
    await expect(chips.nth(1)).toHaveAttribute("aria-pressed", "true");
    await expect(chips.nth(2)).toHaveAttribute("aria-pressed", "true");
    await sheet.getByPlaceholder("Search recipes or type a dish").fill(title);
    await expect(row).toContainText("2 servings (recipe: 12)");
    await row.click();
    await expect(sheet).toHaveCount(0, { timeout: 30_000 });

    await expect
      .poll(() => psql(`SELECT string_agg(servings || ':' || coalesce(array_length(attendees, 1), 0), ',' ORDER BY servings DESC)
        FROM meal_plan_entries WHERE recipe_id IN (SELECT id FROM recipes WHERE title = '${title}')`))
      .toBe("12:0,2:2");
  });

  test("a meal whose recipe is in the bin keeps it through a save, and a restore brings it back", async ({ page }) => {
    const title = `${PREFIX} Binned ${test.info().project.name} ${Date.now()}`;
    const note = `${title} note`;
    written.push(title);
    const recipeId = muffins(title);
    const withNote = planToday("recipe_id, note, servings", `'${recipeId}', '${note}', 6`);
    const without = planToday("recipe_id, servings", `'${recipeId}', 3`);
    psql(`UPDATE recipes SET deleted_at = now() WHERE id = '${recipeId}'`);
    await page.reload({ waitUntil: "domcontentloaded" });

    // The note is its name on the card, once.
    const card = page.locator(`[data-meal-card="${withNote}"]`);
    await expect(card).toContainText(note, { timeout: 30_000 });
    expect(await card.innerText()).toContain(note);
    expect((await card.innerText()).split(note).length - 1, "the note once, not as name and again as note").toBe(1);

    await card.locator("[data-meal-open]").click();
    const sheet = page.getByRole("dialog", { name: note });
    await expect(sheet.getByTestId("meal-recipe-in-bin")).toBeVisible();
    const member = sheet.getByRole("group", { name: "For whom" }).getByRole("button").nth(1);
    await member.click();
    await expect(member).toHaveAttribute("aria-pressed", "true");
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet).toHaveCount(0, { timeout: 30_000 });
    await expect
      .poll(() => psql(`SELECT recipe_id || ' ' || servings || ' ' || note || ' ' || cardinality(attendees) FROM meal_plan_entries WHERE id = '${withNote}'`))
      .toBe(`${recipeId} 6 ${note} 1`);

    // Without a note it has no name, and is still saveable.
    await page.locator(`[data-meal-card="${without}"] [data-meal-open]`).click();
    const unnamed = page.getByRole("dialog", { name: "Meal without a name" });
    await expect(unnamed.getByRole("button", { name: "Save" })).toBeEnabled();
    await unnamed.getByRole("button", { name: "Save" }).click();
    await expect(unnamed).toHaveCount(0);
    expect(psql(`SELECT recipe_id || ' ' || servings FROM meal_plan_entries WHERE id = '${without}'`)).toBe(`${recipeId} 3`);

    // Restored from the bin: the recipe is back on the plan.
    psql(`UPDATE recipes SET deleted_at = NULL WHERE id = '${recipeId}'`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(card).toContainText(title, { timeout: 30_000 });
  });

  test("a meal with just a name keeps its name when a recipe is linked", async ({ page }) => {
    const title = `${PREFIX} Linked ${test.info().project.name} ${Date.now()}`;
    const name = `${title} bei Oma`;
    written.push(title);
    const recipeId = muffins(title);
    const entry = planToday("note", `'${name}'`);
    await page.reload({ waitUntil: "domcontentloaded" });

    await page.locator(`[data-meal-card="${entry}"] [data-meal-open]`).click();
    // The sheet is titled by its dish: the name, then the recipe once linked.
    const sheet = page.getByTestId("meal-sheet");
    await expect(sheet).toHaveAccessibleName(name);
    await sheet.getByRole("button", { name: "Choose a recipe" }).click();
    await sheet.getByPlaceholder("Search recipes or type a dish").fill(title);
    await sheet.getByTestId("meal-recipe-list").getByRole("button", { name: new RegExp(`^${title}`) }).click();
    await expect(sheet.getByRole("textbox", { name: "Note" })).toHaveValue(name);
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet).toHaveCount(0, { timeout: 30_000 });
    await expect
      .poll(() => psql(`SELECT recipe_id || ' ' || note FROM meal_plan_entries WHERE id = '${entry}'`))
      .toBe(`${recipeId} ${name}`);
  });

  test("\"to tomorrow\" takes what was changed in the sheet along, and closing a changed sheet asks", async ({ page }) => {
    const title = `${PREFIX} Tomorrow ${test.info().project.name} ${Date.now()}`;
    written.push(title);
    const entry = planToday("recipe_id, servings", `'${muffins(title)}', 4`);
    const day = psql(`SELECT date + 1 FROM meal_plan_entries WHERE id = '${entry}'`);
    const stored = () => psql(`SELECT date || ' ' || servings || ' ' || coalesce(note, '-') FROM meal_plan_entries WHERE id = '${entry}'`);
    await page.reload({ waitUntil: "domcontentloaded" });
    const sheet = page.getByTestId("meal-sheet");
    const open = () => page.locator(`[data-meal-card="${entry}"] [data-meal-open]`).click();

    // Untouched: closes at once.
    await open();
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);

    // Changed: asks, and "keep editing" keeps it.
    await open();
    await sheet.getByRole("textbox", { name: "Note" }).fill(`${title} note`);
    await page.keyboard.press("Escape");
    const ask = page.getByRole("alertdialog", { name: "Discard changes?" });
    await ask.getByRole("button", { name: "Keep editing" }).click();
    await expect(sheet.getByRole("textbox", { name: "Note" })).toHaveValue(`${title} note`);
    await sheet.getByRole("button", { name: /tomorrow/i }).click();
    await expect(sheet).toHaveCount(0, { timeout: 30_000 });
    await expect.poll(stored).toBe(`${day} 4 ${title} note`);
  });
});
