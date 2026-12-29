import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * /shopping after the redesign, in a real browser: categories in shop order,
 * the item sheet that replaced the row stepper, the undo for "delete ticked
 * items", a failed picture search that says so, and the Bring! line that
 * shows the last real sync instead of "connected".
 *
 * Bring! itself is never contacted: the page's one way to it is
 * POST /api/bring/sync, which is stubbed here (and counted, so a stub that
 * never fired cannot be why a test is green). The service worker is blocked,
 * or it would answer before the route does.
 *
 * Only psql and the app. In a family of its own, `claude-shop-redesign`,
 * removed with its devices afterwards.
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");
test.describe.configure({ mode: "serial" });

const FAMILY = "c1a0de00-0219-4000-8000-00000000f002";
const JOIN_CODE = "CLAUDESHRD";
const DEVICE = "claude-shop-redesign";
const LIST = "00000000-0000-4000-8000-000000000000";

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8" },
  ).trim();
}

function purge() {
  psql(`SELECT set_config('kinboard.hard_delete', 'on', false);
    DELETE FROM devices WHERE family_id = '${FAMILY}' OR hardware_id LIKE '%${DEVICE}%';
    DELETE FROM shopping_items WHERE family_id = '${FAMILY}';
    DELETE FROM bring_removals WHERE family_id = '${FAMILY}';
    DELETE FROM settings WHERE family_id = '${FAMILY}';
    DELETE FROM families WHERE id = '${FAMILY}';`);
}

function seed() {
  psql(`SELECT set_config('kinboard.hard_delete', 'on', false);
    DELETE FROM shopping_items WHERE family_id = '${FAMILY}';
    INSERT INTO shopping_items (family_id, name, category, quantity, unit, notes, checked, created_at) VALUES
      ('${FAMILY}', 'Milch', 'milchprodukte', 2, 'L', 'fettarm', false, now() - interval '5 min'),
      ('${FAMILY}', 'Gouda', 'milchprodukte', 0.4, 'kg', NULL, false, now() - interval '4 min'),
      ('${FAMILY}', 'Haferflocken', 'fruehstueck', 500, 'g', NULL, false, now() - interval '3 min'),
      ('${FAMILY}', 'Butter', 'milchprodukte', NULL, NULL, NULL, false, now() - interval '2 min'),
      ('${FAMILY}', 'Äpfel', 'obst_gemuese', 6, 'Stück', NULL, true, now() - interval '1 min'),
      ('${FAMILY}', 'Spülmittel', 'haushalt', 1, 'Flasche', NULL, true, now());`);
}

const items = () => psql(`SELECT name || '|' || coalesce(quantity::text, '') || '|' || coalesce(unit, '') FROM shopping_items WHERE family_id = '${FAMILY}' ORDER BY name`).split("\n").filter(Boolean);

test.beforeAll(() => {
  purge();
  psql(`INSERT INTO families (id, name, join_code, setup_completed) VALUES ('${FAMILY}', 'claude-shop-redesign', '${JOIN_CODE}', true);
    INSERT INTO settings (family_id, key, value) VALUES ('${FAMILY}', 'locale', '"de"');`);
});

test.beforeEach(async ({ page, browserName }) => {
  seed();
  // Headless WebKit on Linux starts with navigator.onLine = false, so the page
  // would queue every change offline and never ask for a Bring! sync. Safari
  // on a real device reports the network it has.
  if (browserName === "webkit") {
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "onLine", { get: () => true, configurable: true }));
  }
});

test.afterAll(() => {
  purge();
  expect(psql(`SELECT count(*) FROM families WHERE id = '${FAMILY}'`)).toBe("0");
  expect(psql(`SELECT count(*) FROM devices WHERE hardware_id LIKE '%${DEVICE}%'`)).toBe("0");
});

// German, like the family: the strings and "0,4 kg" below are the German ones.
test.use({ serviceWorkers: "block", viewport: { width: 1180, height: 820 }, locale: "de-DE", timezoneId: "Europe/Berlin" });

test("categories come in shop order, and the note shows under the name", async ({ page }) => {
  test.setTimeout(120_000);
  await establishSession(page, JOIN_CODE, DEVICE);
  await page.goto("/shopping", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("shopping-item-name").filter({ hasText: "Milch" })).toBeVisible({ timeout: 60_000 });
  const order = await page.getByTestId("shopping-category").evaluateAll((els) => els.map((e) => e.getAttribute("data-category")));
  expect(order).toEqual(["obst_gemuese", "milchprodukte", "fruehstueck", "haushalt"]);
  await expect(page.getByTestId("shopping-item").filter({ hasText: "Milch" }).getByTestId("shopping-item-quantity")).toHaveText("2 L · fettarm");
  // German decimals
  await expect(page.getByTestId("shopping-item").filter({ hasText: "Gouda" }).getByTestId("shopping-item-quantity")).toHaveText("0,4 kg");
  // No stepper in the rows any more.
  await expect(page.getByTestId("shopping-item-stepper")).toHaveCount(0);
});

test("the sheet steps by the unit, never to zero, and saves name and amount", async ({ page }) => {
  test.setTimeout(120_000);
  await establishSession(page, JOIN_CODE, DEVICE);
  await page.goto("/shopping", { waitUntil: "domcontentloaded" });
  await page.getByTestId("shopping-item-open").filter({ hasText: "Haferflocken" }).click({ timeout: 60_000 });
  const sheet = page.getByTestId("shopping-item-sheet");
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: /erhöhen/ }).click();
  await expect(sheet.getByTestId("shopping-sheet-amount")).toHaveValue("600");
  await sheet.getByLabel("Name").fill("Haferflocken kernig");
  await sheet.getByRole("button", { name: "Speichern" }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(items).toContain("Haferflocken kernig|600.00|g");

  // 0,4 kg: minus cannot go below, plus goes to the next half kilo.
  await page.getByTestId("shopping-item-open").filter({ hasText: "Gouda" }).click();
  await expect(sheet.getByTestId("shopping-sheet-amount")).toHaveValue("0,4");
  await expect(sheet.getByRole("button", { name: /verringern/ })).toBeDisabled();
  await sheet.getByRole("button", { name: /erhöhen/ }).click();
  await expect(sheet.getByTestId("shopping-sheet-amount")).toHaveValue("0,5");
  await page.keyboard.press("Escape");

  // Butter has no amount: minus does nothing, and nothing is deleted.
  await page.getByTestId("shopping-item-open").filter({ hasText: "Butter" }).click();
  await expect(sheet.getByRole("button", { name: /verringern/ })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect.poll(items).toContain("Butter||");
});

test("deleting the ticked items can be undone", async ({ page }) => {
  test.setTimeout(120_000);
  await establishSession(page, JOIN_CODE, DEVICE);
  await page.goto("/shopping", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("shopping-item-name").filter({ hasText: "Äpfel" })).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("shopping-more").click();
  await page.getByRole("menuitem", { name: /2 erledigte löschen/ }).click();
  await expect.poll(items).toHaveLength(4);
  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect.poll(items).toHaveLength(6);
  await expect(page.getByTestId("shopping-item-name").filter({ hasText: "Spülmittel" })).toBeVisible();
});

test("a failed picture search says so instead of 'no pictures found'", async ({ page }) => {
  test.setTimeout(120_000);
  let hits = 0;
  await page.route("**/api/images/search**", (route) => {
    hits++;
    return route.fulfill({ status: 500, json: { error: "down" } });
  });
  await establishSession(page, JOIN_CODE, DEVICE);
  await page.goto("/shopping", { waitUntil: "domcontentloaded" });
  await page.getByTestId("shopping-item-open").filter({ hasText: "Milch" }).click({ timeout: 60_000 });
  await page.getByTestId("shopping-item-sheet").getByRole("button", { name: "Bild suchen" }).click();
  await expect(page.getByTestId("image-search-failed")).toBeVisible();
  await expect(page.getByText("Keine Bilder gefunden")).toHaveCount(0);
  expect(hits).toBeGreaterThan(0);
});

test("renaming an open linked item records the old Bring! key as removed (migration 128)", () => {
  const removals = () => psql(`SELECT bring_item_id FROM bring_removals WHERE family_id = '${FAMILY}' ORDER BY id`).split("\n").filter(Boolean);
  psql(`DELETE FROM bring_removals WHERE family_id = '${FAMILY}';
    UPDATE shopping_items SET bring_item_id = name, bring_list_id = '${LIST}', bring_checked = checked WHERE family_id = '${FAMILY}' AND name IN ('Milch', 'Spülmittel');`);
  // What the sheet's save sends for a rename (renameUnlinks + UNLINKED).
  psql(`UPDATE shopping_items SET name = 'Hafermilch', bring_item_id = NULL, bring_checked = NULL, bring_list_id = NULL, bring_spec = NULL WHERE family_id = '${FAMILY}' AND name = 'Milch';`);
  // A ticked item unlinked (not a rename the sheet sends, but the trigger's other edge) records nothing.
  psql(`UPDATE shopping_items SET bring_item_id = NULL WHERE family_id = '${FAMILY}' AND name = 'Spülmittel';`);
  // A plain edit of a linked item records nothing either.
  psql(`UPDATE shopping_items SET bring_item_id = 'Gouda' WHERE family_id = '${FAMILY}' AND name = 'Gouda';
    UPDATE shopping_items SET quantity = 0.5 WHERE family_id = '${FAMILY}' AND name = 'Gouda';`);
  expect(removals()).toEqual(["Milch"]);
  psql(`DELETE FROM bring_removals WHERE family_id = '${FAMILY}';`);
});

test.describe("the Bring! line shows the last real sync", () => {
  test.beforeEach(() => {
    psql(`INSERT INTO settings (family_id, key, value) VALUES ('${FAMILY}', 'bring_settings',
      '{"credentials":{"uuid":"u","email":"e","name":"n","defaultListId":"${LIST}","expiresAt":0},"selectedListId":"${LIST}","autoSync":false,"twoWaySync":true,"syncCategories":true}')
      ON CONFLICT (family_id, key) DO UPDATE SET value = EXCLUDED.value;`);
  });
  test.afterEach(() => psql(`DELETE FROM settings WHERE family_id = '${FAMILY}' AND key = 'bring_settings';`));

  test("a sync that went through", async ({ page }) => {
    test.setTimeout(120_000);
    let hits = 0;
    await page.route("**/api/bring/sync", (route) => {
      hits++;
      return route.fulfill({ json: { status: "synced", added: 0, updated: 0, pushed: 0, removed: 0 } });
    });
    await establishSession(page, JOIN_CODE, DEVICE);
    await page.goto("/shopping", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("bring-status")).toHaveAttribute("data-state", "ok", { timeout: 60_000 });
    await expect(page.getByTestId("bring-status")).toContainText("synchronisiert");
    expect(hits).toBeGreaterThan(0);
  });

  test("a dead sign-in, and a change made while it is dead", async ({ page }) => {
    test.setTimeout(120_000);
    let hits = 0;
    await page.route("**/api/bring/sync", (route) => {
      hits++;
      return route.fulfill({ status: 401, json: { error: "Token expired" } });
    });
    await establishSession(page, JOIN_CODE, DEVICE);
    await page.goto("/shopping", { waitUntil: "domcontentloaded" });
    const status = page.getByTestId("bring-status");
    await expect(status).toHaveAttribute("data-state", "signin", { timeout: 60_000 });
    await expect(status).toHaveAttribute("href", "/settings/bring");
    const before = hits;
    // A change asks for a sync; its failure is told once, quietly.
    await page.getByTestId("shopping-item-tick").first().click();
    await expect(page.getByText("Bring! braucht eine neue Anmeldung. Die Liste hier ist gespeichert.")).toBeVisible({ timeout: 10_000 });
    expect(hits).toBeGreaterThan(before);
  });
});

for (const path of ["/shopping", "/einkaufen"]) {
  test(`${path} keeps the next draft, submits once and selects a suggestion by keyboard`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.route("**/api/catalog/search?**", (route) => route.fulfill({
      json: { results: ["Mandeldrink", "Haferdrink"].map((name) => ({
        name, category: "milchprodukte", source: "local", id: null,
      })) },
    }));
    const saved: string[] = [];
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    await page.route(/\/rest\/v1\/shopping_items(?:\?|$)/, async (route) => {
      if (route.request().method() === "POST") {
        saved.push(route.request().postDataJSON().name);
        await pending;
      }
      await route.continue();
    });
    await establishSession(page, JOIN_CODE, DEVICE);
    await page.goto(path, { waitUntil: "domcontentloaded" });
    if (path === "/einkaufen") await page.getByTestId("einkaufen-add").click({ timeout: 60_000 });
    const field = page.getByRole("combobox").first();
    await field.fill("Saft");
    await field.press("Enter");
    await field.press("Enter");
    await field.fill("2 L Drink");
    await expect.poll(() => saved.length).toBeGreaterThan(0);
    release();
    await expect.poll(items).toContain("Saft||");
    await expect(field).toHaveValue("2 L Drink");
    await expect(page.getByRole("option")).toHaveCount(2);
    await field.press("ArrowDown");
    await field.press("ArrowDown");
    await expect(page.getByRole("option", { selected: true })).toContainText("Haferdrink");
    await field.press("Enter");
    await expect.poll(items).toContain("Haferdrink|2.00|L");
    await expect(field).toHaveValue("");
    expect(saved).toEqual(["Saft", "Haferdrink"]);
  });
}
