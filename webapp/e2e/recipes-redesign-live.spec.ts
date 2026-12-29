import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * The recipe pages against a live stack, on a family of the spec's own.
 *
 * - Saving the edit form changed nothing it should not: a save without a
 *   change left groups, shopping categories, step pictures, an empty
 *   difficulty and empty servings exactly as they were (they used to become
 *   none, none, none, "Mittel" and 4), and a changed line writes that row only.
 * - Search together with a tag chip finds recipes (it always found none).
 * - Cooking mode keeps its ticks over a reload, and a tick while cooking is
 *   not a "buy this" in the shopping sheet, which starts with everything
 *   selected and confirms the add.
 * - Every import goes through one preview that is saved as shown (the page
 *   is fetched once) and says why when it fails; a failed Chefkoch search
 *   says Chefkoch is not answering instead of "nothing found".
 *
 * Imports and the Chefkoch search are stubbed with page.route — nothing here
 * reaches a recipe site. `serviceWorkers: "block"`, because the PWA worker
 * would otherwise answer before the route, and every route counts its hits.
 */
const FAMILY_CODE = process.env.FAMILY_CODE ?? "";
test.skip(!FAMILY_CODE, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial" });
test.use({ serviceWorkers: "block", locale: "de-DE" });

const psql = (sql: string): string =>
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", sql], {
    encoding: "utf8",
  }).trim();

let family: OwnFamily | null = null;
let prefix = "";
const ids: Record<string, string> = {};

/** A recipe of this family; `columns` maps further columns to SQL literals. */
const insertRecipe = (title: string, columns: Record<string, string> = {}) => {
  const names = ["family_id", "title", ...Object.keys(columns)].join(", ");
  const values = [`'${family!.id}'`, `'${title}'`, ...Object.values(columns)].join(", ");
  return psql(`INSERT INTO recipes (${names}) VALUES (${values}) RETURNING id`).split("\n")[0];
};

test.beforeAll(async ({}, testInfo) => {
  prefix = `e2e-recipes-redesign-live-${testInfo.project.name}-`;
  family = createOwnFamily(prefix);
  psql(`INSERT INTO settings (family_id, key, value) VALUES ('${family.id}', 'locale', '"de"')`);
  // Groups, categories, a step picture, no difficulty, no servings.
  // servings defaults to 4 in the table; this recipe says nothing about it.
  // A 0 cook time (imports write PT0M), a total longer than prep + cook (the
  // dough rests overnight) and an untrimmed description: none of it may be
  // rewritten by a save that does not touch it.
  ids.cookies = insertRecipe("Plätzchen", {
    servings: "NULL",
    description: "E'Omas Rezept.\\n'",
    prep_time_minutes: "20",
    cook_time_minutes: "0",
    total_time_minutes: "1440",
    instructions: `$$[{"step":1,"text":"Teig kneten."},{"step":2,"text":"Backen.","image_url":"/games/jigsaw/samples/sample-3.jpg"}]$$::jsonb`,
  });
  psql(`INSERT INTO recipe_ingredients (recipe_id, name, quantity, unit, group_name, notes, category, sort_order) VALUES
    ('${ids.cookies}', 'Mehl', 280, 'g', 'Vanillekipferl', NULL, 'backen', 0),
    ('${ids.cookies}', 'Zucker', 0.333, 'TL', 'Vanillekipferl', 'fein', NULL, 1),
    ('${ids.cookies}', 'Mehl', 300, 'g', 'Spitzbuben', NULL, 'backen', 2),
    ('${ids.cookies}', 'Knoblauch', 3, 'Zehen', 'Spitzbuben', NULL, 'obst_gemuese', 3)`);
  ids.pancakes = insertRecipe("Pfannkuchen", { servings: "3" });
  ids.panveg = insertRecipe("Pfannengemüse", { servings: "2" });
  const veg = psql(`INSERT INTO recipe_tags (family_id, name) VALUES ('${family.id}', 'Vegetarisch') RETURNING id`).split("\n")[0];
  psql(`INSERT INTO recipe_tag_assignments (recipe_id, tag_id) VALUES ('${ids.pancakes}', '${veg}')`);
  ids.soup = insertRecipe("Linsensuppe", {
    servings: "4",
    instructions: `$$[{"step":1,"text":"Gemüse würfeln."},{"step":2,"text":"Linsen kochen."},{"step":3,"text":"Abschmecken."}]$$::jsonb`,
  });
  psql(`INSERT INTO recipe_ingredients (recipe_id, name, quantity, unit, sort_order) VALUES
    ('${ids.soup}', 'Tellerlinsen', 300, 'g', 0), ('${ids.soup}', 'Milch', 0.333, 'L', 1), ('${ids.soup}', 'Brühe', 1, 'Packung', 2)`);
  psql(`INSERT INTO shopping_items (family_id, name, quantity, unit, checked) VALUES ('${family.id}', 'Milch', 1, 'L', false)`);
});

test.afterAll(() => {
  if (!prefix) return;
  psql(`DELETE FROM shopping_items WHERE family_id IN (SELECT id FROM families WHERE name LIKE '${prefix}%')`);
  deleteOwnFamilies(prefix);
});

async function open(page: Page, path: string) {
  await establishSession(page, family!.joinCode, `e2e recipes ${test.info().project.name}`);
  // WebKit: the app's own re-navigation after the session page can land on
  // top of this goto ("interrupted by another navigation"); once more after
  // it settles.
  try {
    await page.goto(path, { waitUntil: "domcontentloaded" });
  } catch (error) {
    if (!String(error).includes("interrupted by another navigation")) throw error;
    await page.waitForTimeout(2500);
    await page.goto(path, { waitUntil: "domcontentloaded" });
  }
  await expect(page.locator("main#main-content")).toBeVisible({ timeout: 60_000 });
  // The app replaces its own URL once after a load (WebKit late): let it pass.
  await page.waitForTimeout(2500);
}

const snapshot = (recipeId: string) => ({
  recipe: psql(`SELECT row_to_json(r)::text FROM (SELECT * FROM recipes WHERE id = '${recipeId}') r`),
  ingredients: psql(`SELECT json_agg(i ORDER BY sort_order)::text FROM recipe_ingredients i WHERE recipe_id = '${recipeId}'`),
});

test("the edit form saves without losing what it does not show", async ({ page }) => {
  const before = snapshot(ids.cookies);
  await open(page, `/recipes/${ids.cookies}/edit`);
  const lines = page.getByTestId("ingredient-line");
  await expect(lines).toHaveCount(4, { timeout: 60_000 });
  await expect(lines.nth(1)).toHaveValue("⅓ TL Zucker, fein");
  await expect(page.getByText("Spitzbuben", { exact: true })).toBeVisible();

  // Unchanged: nothing written, not even updated_at.
  await page.getByRole("button", { name: "Speichern" }).click();
  await page.waitForURL(`**/recipes/${ids.cookies}`);
  expect(snapshot(ids.cookies)).toEqual(before);

  // One changed line: that row only, its group and category kept.
  await page.goto(`/recipes/${ids.cookies}/edit`, { waitUntil: "domcontentloaded" });
  await expect(lines).toHaveCount(4, { timeout: 60_000 });
  await lines.nth(0).fill("1,5 kg Mehl");
  await expect(page.getByTestId("ingredient-preview").first()).toContainText("1,5");
  await page.getByRole("button", { name: "Speichern" }).click();
  await page.waitForURL(`**/recipes/${ids.cookies}`);
  const after = snapshot(ids.cookies);
  const rows = (s: string) => JSON.parse(s) as Record<string, unknown>[];
  expect(rows(after.ingredients)[0]).toMatchObject({ name: "Mehl", quantity: 1.5, unit: "kg", group_name: "Vanillekipferl", category: "backen" });
  expect(rows(after.ingredients).slice(1)).toEqual(rows(before.ingredients).slice(1));
  const recipe = JSON.parse(after.recipe);
  expect(recipe).toMatchObject({ difficulty: null, servings: null });
  expect(recipe.instructions[1].image_url).toBe("/games/jigsaw/samples/sample-3.jpg");
  expect(recipe).toMatchObject({ prep_time_minutes: 20, cook_time_minutes: 0, total_time_minutes: 1440, description: "Omas Rezept.\n" });

  // Editing prep keeps a total that was more than prep + cook.
  await page.goto(`/recipes/${ids.cookies}/edit`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("#cookTime")).toHaveValue("0", { timeout: 60_000 });
  await page.locator("#prepTime").fill("25");
  await page.getByRole("button", { name: "Speichern" }).click();
  await page.waitForURL(`**/recipes/${ids.cookies}`);
  expect(JSON.parse(snapshot(ids.cookies).recipe)).toMatchObject({ prep_time_minutes: 25, cook_time_minutes: 0, total_time_minutes: 1440 });
});

test("search and a tag chip together", async ({ page }) => {
  await open(page, "/recipes");
  await page.getByRole("searchbox", { name: "Rezept oder Zutat suchen…" }).fill("Pfann");
  await expect(page.getByRole("heading", { name: "Pfannengemüse" })).toBeVisible();
  await page.getByRole("button", { name: "Vegetarisch" }).click();
  await expect(page.getByRole("heading", { name: "Pfannkuchen" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pfannengemüse" })).toHaveCount(0);
  // The subtitle counts the collection, whatever the filter.
  await page.getByRole("button", { name: "Favoriten" }).click();
  await expect(page.getByText("4 Rezepte in deiner Sammlung")).toBeVisible();
});

test("cooking mode keeps its ticks, and they are not a shopping choice", async ({ page }) => {
  await open(page, `/recipes/${ids.soup}`);
  await page.getByTestId("start-cooking").click();
  await page.getByRole("checkbox", { name: /Gemüse würfeln/ }).click();
  await page.getByRole("checkbox", { name: /Milch/ }).click();
  await expect(page.getByText("1 von 3 Schritten")).toBeVisible();

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("checkbox", { name: /Gemüse würfeln/ })).toHaveAttribute("aria-checked", "true", { timeout: 60_000 });
  await expect(page.getByRole("checkbox", { name: /Milch/ })).toHaveAttribute("aria-checked", "true");

  // Leave the cooking view: the ticks stay, the page offers to carry on.
  await page.getByRole("button", { name: /Kochansicht schließen/ }).click();
  await expect(page.getByTestId("start-cooking")).toContainText("Weiterkochen");

  await page.getByRole("button", { name: "Auf die Einkaufsliste" }).first().click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("3 von 3 ausgewählt")).toBeVisible();
  // Milk is on the list already, and says so; amounts as bought (0,333 L → 0,35 L, a pack whole).
  await expect(sheet.getByText("schon auf der Liste")).toHaveCount(1);
  await expect(sheet.getByTestId("recipe-shopping-list")).toContainText("0,35 L");
  await sheet.getByRole("button", { name: "3 Zutaten hinzufügen" }).click();
  await expect(page.getByText("3 Zutaten auf der Einkaufsliste")).toBeVisible({ timeout: 30_000 });
  expect(psql(`SELECT quantity::float8 FROM shopping_items WHERE family_id = '${family!.id}' AND name = 'Tellerlinsen'`)).toBe("300");
  expect(psql(`SELECT quantity::float8 FROM shopping_items WHERE family_id = '${family!.id}' AND name = 'Brühe'`)).toBe("1");

  // Fertig clears the ticks.
  await page.getByTestId("start-cooking").click();
  await page.getByRole("button", { name: "Fertig" }).first().click();
  await expect(page.getByTestId("start-cooking")).toHaveText(/^\s*Kochen\s*$/);
});

test("an import shows a preview, saves what it showed, and says why it failed", async ({ page }) => {
  let hits = 0;
  await page.route("**/api/recipes/import", async (route) => {
    hits++;
    const { url } = route.request().postDataJSON() as { url: string };
    if (url.includes("kaputt")) {
      await route.fulfill({ status: 404, json: { error: "No recipe found on this page.", code: "no_recipe" } });
      return;
    }
    await route.fulfill({
      json: {
        title: "Testrezept Kürbissuppe",
        description: null,
        source_url: url,
        source_domain: "rezepte.example",
        image_url: null,
        servings: null,
        prep_time_minutes: null,
        cook_time_minutes: null,
        total_time_minutes: null,
        difficulty: null,
        instructions: [{ step: 1, text: "Kürbis kochen." }],
        ingredients: [
          { name: "Kürbis", quantity: 1, unit: "kg", notes: null, category: null, sort_order: 0 },
          { name: "Sahne", quantity: 0.5, unit: "Becher", notes: null, category: null, sort_order: 1 },
        ],
      },
    });
  });

  await open(page, "/recipes/new");
  const field = page.getByLabel("Link zum Rezept");
  await field.fill("https://rezepte.example/kaputt");
  await page.getByRole("button", { name: "Rezept laden" }).click();
  await expect(page.getByTestId("recipe-import-error")).toContainText("Auf dieser Seite wurde kein Rezept gefunden.");

  await field.fill("https://rezepte.example/kuerbis");
  await page.getByRole("button", { name: "Rezept laden" }).click();
  const preview = page.getByTestId("recipe-import-preview");
  await expect(preview).toContainText("2 Zutaten · 1 Schritt");
  await expect(preview).toContainText("½ Becher");
  await expect(preview).not.toContainText("0 Min");
  const before = hits;
  await preview.getByRole("button", { name: "In Sammlung speichern" }).click();
  await page.waitForURL(/\/recipes\/[0-9a-f-]{36}$/);
  expect(hits, "saving does not fetch the page again").toBe(before);
  await expect(page.getByRole("heading", { name: "Testrezept Kürbissuppe", level: 1 })).toBeVisible();
  // No invented servings or difficulty.
  expect(psql(`SELECT coalesce(servings::text,'null') || ' ' || coalesce(difficulty,'null') FROM recipes WHERE family_id='${family!.id}' AND title='Testrezept Kürbissuppe'`)).toBe("null null");

  // The same link again: it is already in the collection.
  await page.goto("/recipes", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  await page.getByRole("button", { name: "Importieren" }).click();
  await page.getByLabel("Link zum Rezept").fill("https://rezepte.example/kuerbis");
  await page.getByRole("button", { name: "Rezept laden" }).click();
  await expect(page.getByRole("dialog")).toContainText("schon in deiner Sammlung");
  expect(hits).toBeGreaterThan(0);
});

test("a failed Chefkoch search is not 'nothing found'", async ({ page }) => {
  let hits = 0;
  await page.route("**/api/recipes/search**", async (route) => {
    hits++;
    await route.fulfill({ status: 500, json: { error: "Failed to search recipes" } });
  });
  await open(page, "/recipes/search");
  await page.getByRole("searchbox", { name: "Chefkoch durchsuchen" }).fill("Lasagne");
  await expect(page.getByText("Chefkoch ist gerade nicht erreichbar")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Keine Rezepte gefunden")).toHaveCount(0);
  expect(hits).toBeGreaterThan(0);
});

test("the recipe actions and both views fit a 320px phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await open(page, "/recipes");
  const create = page.locator('main a[href="/recipes/new"]').first();
  await expect(create).toBeVisible();
  expect(await create.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth;
  })).toBe(true);
  for (const name of ["Listenansicht", "Rasteransicht"]) {
    const mode = page.getByRole("button", { name, exact: true });
    await mode.click();
    await expect(mode).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("heading", { name: "Pfannkuchen" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
});
