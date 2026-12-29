import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * A recipe changed on another device while its edit form is open here: both
 * changes are saved, and where both changed the same line the page asks. The
 * rules are recipe-edit.spec.ts's, the database's part
 * recipe-edits-keep-both-db.spec.ts's.
 */
test.skip(!process.env.FAMILY_CODE, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial" });
test.setTimeout(150_000);

const psql = (sql: string): string =>
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", sql], {
    encoding: "utf8",
  }).trim();

let family: OwnFamily;
let prefix = "";
let recipe = "";
test.beforeAll(async ({}, testInfo) => {
  prefix = `e2e-recipe-together-${testInfo.project.name}-`;
  family = createOwnFamily(prefix);
});
test.beforeEach(() => {
  recipe = psql(`INSERT INTO recipes (family_id, title, servings) VALUES ('${family.id}', 'Brot', 4) RETURNING id`).split("\n")[0];
  psql(`INSERT INTO recipe_ingredients (recipe_id, name, quantity, unit, sort_order) VALUES
    ('${recipe}', 'Mehl', 500, 'g', 0), ('${recipe}', 'Salz', 1, 'TL', 1)`);
});
test.afterAll(() => {
  if (prefix) deleteOwnFamilies(prefix);
});

const stored = () =>
  psql(`SELECT r.title || ': ' || (SELECT string_agg(concat_ws(' ', i.quantity::float, i.unit, i.name), ', ' ORDER BY i.sort_order)
    FROM recipe_ingredients i WHERE i.recipe_id = r.id) FROM recipes r WHERE r.id = '${recipe}'`);
/** What the other device saves meanwhile. */
const elsewhere = () =>
  psql(`UPDATE recipe_ingredients SET quantity = 600 WHERE recipe_id = '${recipe}' AND name = 'Mehl';
    INSERT INTO recipe_ingredients (recipe_id, name, quantity, unit, sort_order) VALUES ('${recipe}', 'Hefe', 1, 'Packung', 2);`);

async function openForm(page: Page) {
  await establishSession(page, family.joinCode, `e2e recipe together ${test.info().project.name}`);
  const path = `/recipes/${recipe}/edit`;
  // WebKit: the app's own move off the session page can land on top of this
  // goto ("interrupted by another navigation"); once more after it settles.
  try {
    await page.goto(path, { waitUntil: "domcontentloaded" });
  } catch (error) {
    if (!String(error).includes("interrupted by another navigation")) throw error;
    await page.waitForTimeout(2500);
    await page.goto(path, { waitUntil: "domcontentloaded" });
  }
  await expect(page.getByTestId("ingredient-line")).toHaveCount(2, { timeout: 90_000 });
  await page.waitForTimeout(2500);
}

test("a new title here and new ingredients there are both saved", async ({ page }) => {
  await openForm(page);
  await page.getByLabel("Title").first().fill("Sauerteigbrot");
  elsewhere();
  // Long enough for the change to reach the page, whose form keeps what it shows.
  await page.waitForTimeout(3000);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  // Before the recipe's page has loaded: the message is gone after a few seconds.
  await expect.poll(stored).toBe("Sauerteigbrot: 600 g Mehl, 1 TL Salz, 1 Packung Hefe");
  await expect(page.getByText("What was changed on another device is in there too.")).toBeVisible();
  await page.waitForURL(`**/recipes/${recipe}`);
});

test("the same line changed on both: nothing is written until somebody chooses", async ({ page }) => {
  await openForm(page);
  await page.getByLabel("Title").first().fill("Sauerteigbrot");
  await page.getByTestId("ingredient-line").first().fill("450 g Mehl");
  elsewhere();
  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click();
  const ask = page.getByRole("alertdialog", { name: "Also changed somewhere else" });
  await expect(ask.getByTestId("recipe-conflicts")).toContainText("600 g Mehl");
  await expect(ask).toBeVisible();
  expect(stored()).toBe("Brot: 600 g Mehl, 1 TL Salz, 1 Packung Hefe");

  // Back: the form is as it was.
  await ask.getByRole("button", { name: "Back to the form" }).click();
  await expect(page.getByTestId("ingredient-line").first()).toHaveValue("450 g Mehl");

  await save.click();
  await ask.getByRole("button", { name: "Save my version" }).click();
  await page.waitForURL(`**/recipes/${recipe}`);
  expect(stored()).toBe("Sauerteigbrot: 450 g Mehl, 1 TL Salz, 1 Packung Hefe");
});

test("keeping the other version still saves the rest", async ({ page }) => {
  await openForm(page);
  await page.getByLabel("Title").first().fill("Sauerteigbrot");
  await page.getByTestId("ingredient-line").first().fill("450 g Mehl");
  elsewhere();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Keep the other version" }).click();
  await page.waitForURL(`**/recipes/${recipe}`);
  expect(stored()).toBe("Sauerteigbrot: 600 g Mehl, 1 TL Salz, 1 Packung Hefe");
});
