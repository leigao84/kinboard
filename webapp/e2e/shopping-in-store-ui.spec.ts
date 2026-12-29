import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { establishSession } from "./session";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { routeSetting } from "./helpers/route-setting";
import { dbContainer } from "./whole-database";

/**
 * /einkaufen in the shop, in a real browser: a list that stands still under
 * the thumb, the counter ticked items go behind, the product photos, and the
 * way out. Without a network: offline-shopping-live.spec.ts. Needs FAMILY_CODE
 * and a running stack; works in a family of its own.
 */
test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE and a running stack");
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 }, locale: "de-DE", timezoneId: "Europe/Berlin" });
test.describe.configure({ mode: "default", timeout: 180_000 });

const PREFIX = "e2e-in-store-";
const PHOTO = "/storage/v1/object/public/shopping-images/e2e/milk.png";
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let family: OwnFamily;

const psql = (sql: string) =>
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8" }).trim();
const rows = () => psql(`SELECT name || '|' || coalesce(checked, false) FROM shopping_items WHERE family_id = '${family.id}'`).split("\n").filter(Boolean).sort();

test.beforeAll(() => {
  family = createOwnFamily(PREFIX);
});
test.afterAll(() => {
  if (!family) return;
  psql(`DELETE FROM shopping_items WHERE family_id = '${family.id}'`);
  deleteOwnFamilies(PREFIX);
});

test.beforeEach(async ({ page, browserName, baseURL }) => {
  psql(`DELETE FROM shopping_items WHERE family_id = '${family.id}';
    INSERT INTO shopping_items (family_id, name, category, quantity, unit, checked, image_url, created_at) VALUES
      ('${family.id}', 'Äpfel', 'obst_gemuese', 1.5, 'kg', false, NULL, now() - interval '9 min'),
      ('${family.id}', 'Möhren', 'obst_gemuese', 1, 'Bund', false, NULL, now() - interval '8 min'),
      ('${family.id}', 'Tomaten', 'obst_gemuese', 500, 'g', false, NULL, now() - interval '7 min'),
      ('${family.id}', 'Milch', 'milchprodukte', 3, 'L', false, '${PHOTO}', now() - interval '6 min'),
      ('${family.id}', 'Butter', 'milchprodukte', NULL, NULL, false, '/storage/v1/object/public/shopping-images/e2e/gone.png', now() - interval '5 min');`);
  if (browserName === "webkit") {
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "onLine", { get: () => true, configurable: true }));
  }
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "de", url: baseURL! }]);
  await page.route(`**${PHOTO}`, (route) => route.fulfill({ contentType: "image/png", body: PIXEL }));
  await establishSession(page, family.joinCode, "claude-in-store");
});

const box = (page: Page, name: string) => page.getByRole("checkbox", { name: new RegExp(`^${name}`) });
const top = async (page: Page, name: string) => Math.round((await box(page, name).boundingBox())!.y);
async function open(page: Page, path = "/einkaufen") {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await expect(box(page, "Milch")).toBeVisible({ timeout: 90_000 });
  // The app moves to the same address once more shortly after a load.
  await page.waitForTimeout(3_000);
}

test("nothing moves while several items are ticked; then the list closes up behind the counter", async ({ page }) => {
  await open(page);
  const milk = await top(page, "Milch");
  await box(page, "Äpfel").click();
  await expect(box(page, "Äpfel")).toBeChecked();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Noch 4 Artikel");
  await page.waitForTimeout(1_500);
  await box(page, "Möhren").click();
  // The finger stays on the glass, so the list is held for as long as this takes.
  await page.evaluate(() => void window.dispatchEvent(new Event("pointerdown")));
  // Somebody at home adds, deletes and sorts into another aisle meanwhile.
  psql(`INSERT INTO shopping_items (family_id, name, category, checked) VALUES ('${family.id}', 'Bananen', 'obst_gemuese', false);
    DELETE FROM shopping_items WHERE family_id = '${family.id}' AND name = 'Tomaten';
    UPDATE shopping_items SET category = 'backwaren', name = 'Butter, gesalzen' WHERE family_id = '${family.id}' AND name = 'Butter';`);
  // Their change is here, in the place the row had.
  await expect(box(page, "Butter, gesalzen")).toBeVisible({ timeout: 15_000 });
  expect(await top(page, "Milch")).toBe(milk);
  await expect(box(page, "Äpfel")).toBeChecked();
  await expect(box(page, "Bananen")).toHaveCount(0);
  await page.evaluate(() => void window.dispatchEvent(new Event("pointerup")));

  await expect(box(page, "Äpfel")).toHaveCount(0, { timeout: 10_000 });
  await expect(box(page, "Bananen")).toBeVisible({ timeout: 15_000 });
  expect(await top(page, "Milch")).toBeLessThan(milk);

  await page.getByTestId("einkaufen-ticked").click();
  const sheet = page.getByTestId("einkaufen-done");
  await sheet.getByRole("checkbox", { name: "Äpfel" }).click();
  await expect.poll(rows).toContain("Äpfel|false");
  await sheet.getByRole("button", { name: "Schließen" }).last().click();
  await expect(box(page, "Äpfel")).not.toBeChecked();
  await expect.poll(rows).toContain("Möhren|true");
});

test("the keyboard ticks a row and goes on with the next one", async ({ page }) => {
  await open(page);
  await box(page, "Möhren").focus();
  await page.keyboard.press("Space");
  await expect(box(page, "Möhren")).toBeChecked();
  await expect(box(page, "Möhren")).toHaveCount(0, { timeout: 10_000 });
  await expect(box(page, "Tomaten")).toBeFocused();
});

test("a row in view keeps its place when rows above it close up", async ({ page }) => {
  psql(`INSERT INTO shopping_items (family_id, name, category, checked, created_at)
    SELECT '${family.id}', 'Sorte ' || n, 'getraenke', false, now() + n * interval '1 second' FROM generate_series(10, 40) n;`);
  await open(page);
  await box(page, "Äpfel").click();
  await box(page, "Möhren").click();
  await page.evaluate(() => window.scrollTo({ top: 900, behavior: "instant" }));
  const place = await top(page, "Sorte 20");
  await expect(box(page, "Äpfel")).toHaveCount(0, { timeout: 10_000 });
  expect(Math.abs((await top(page, "Sorte 20")) - place)).toBeLessThanOrEqual(1);
});

test("a photo opens large without ticking, ticks from there, and a missing one leaves nothing behind", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("einkaufen-item-photo")).toHaveCount(1); // the butter's is gone
  await page.getByRole("button", { name: "Foto von Milch zeigen" }).click();
  const dialog = page.getByRole("dialog", { name: "Milch" });
  await expect(dialog).toContainText("3 L");
  await dialog.getByRole("button", { name: "Schließen" }).last().click();
  await expect(box(page, "Milch")).not.toBeChecked();
  await page.getByRole("button", { name: "Foto von Milch zeigen" }).click();
  await dialog.getByRole("button", { name: "Abhaken" }).click();
  await expect(box(page, "Milch")).toBeChecked();
  await expect.poll(rows).toContain("Milch|true");
});

test("edit list: the amount from the row, the cross deletes", async ({ page }) => {
  await open(page);
  await page.getByTestId("einkaufen-more").click();
  await expect(page.getByText(/^Der Bildschirm (bleibt an|kann ausgehen)\.$/)).toBeVisible();
  await page.getByRole("menuitem", { name: "Liste bearbeiten" }).click();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await page.getByRole("button", { name: /^Tomaten/ }).first().click();
  const sheet = page.getByTestId("shopping-item-sheet");
  await sheet.getByTestId("shopping-sheet-amount").fill("750");
  await sheet.getByRole("button", { name: "Speichern" }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole("button", { name: "Butter entfernen" }).click();
  await expect.poll(rows).not.toContain("Butter|false");
  await page.getByRole("button", { name: "Zurück", exact: true }).click();
  await expect(box(page, "Tomaten")).toContainText("750 g");
});

test("'sync now' says the list is up to date only when it is", async ({ page }) => {
  await routeSetting(page, "bring_settings", () => ({ value: { credentials: { uuid: "claude" }, selectedListId: "claude" } }));
  let bring = 200;
  await page.route("**/api/bring/sync", (route) => route.fulfill({ status: bring, json: bring === 200 ? { status: "synced" } : { error: "down" } }));
  let list = 200;
  await page.route("**/rest/v1/shopping_items?*", (route) =>
    route.request().method() === "GET" && list !== 200 ? route.fulfill({ status: list, json: { message: "down" } }) : route.fallback());
  await open(page);
  const sync = async (says: string) => {
    await page.getByTestId("einkaufen-more").click();
    await page.getByRole("menuitem", { name: "Jetzt abgleichen" }).click();
    // A click in the instant the menu is taken off the page can open it and close it again at once.
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(page.getByText(says, { exact: false })).toBeVisible({ timeout: 20_000 });
    // A tap while the menu is still closing does not open it again.
    await expect(page.getByRole("menu")).toHaveCount(0);
  };
  const upToDate = page.getByText("Die Liste ist aktuell.");

  list = 400;
  await sync("Einkaufsliste konnte nicht geladen werden");
  await expect(upToDate).toHaveCount(0);
  list = 200;
  bring = 502;
  await sync("Bring! war nicht erreichbar.");
  await expect(upToDate).toHaveCount(0);
  bring = 200;
  await sync("Die Liste ist aktuell.");
});

test("done asks only when something is ticked, and goes back to where one came from", async ({ page }) => {
  await page.goto("/shopping", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("shopping-item").first()).toBeVisible({ timeout: 90_000 });
  await page.waitForTimeout(3_000);
  await page.getByRole("link", { name: "Im Laden" }).click();
  await expect(box(page, "Milch")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("einkaufen-finish").click();
  await expect(page).toHaveURL(/\/shopping$/, { timeout: 60_000 });

  // From Home, with something ticked.
  await page.evaluate(() => sessionStorage.setItem("tiedenwerk-einkaufen-entered-from", "/"));
  await open(page);
  await box(page, "Milch").click();
  await expect.poll(rows).toContain("Milch|true");
  await page.getByTestId("einkaufen-finish").click();
  const sheet = page.getByTestId("einkaufen-finish-sheet");
  await expect(sheet).toContainText("4 Artikel sind noch offen und bleiben auf der Liste. 1 hast du erledigt.");
  await sheet.getByRole("button", { name: "Weiter einkaufen" }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByTestId("einkaufen-finish").click();
  await sheet.getByRole("button", { name: "Erledigte löschen und schließen" }).click();
  await expect(page).toHaveURL(/:\d+\/$/, { timeout: 60_000 });
  expect(rows()).toEqual(["Butter|false", "Möhren|false", "Tomaten|false", "Äpfel|false"]);
});

test("a delete the server refuses, or no server at all: the page stays, says so, and nothing is lost", async ({ page }) => {
  await open(page);
  await box(page, "Milch").click();
  await expect.poll(rows).toContain("Milch|true");
  let refused = 0;
  await page.route("**/rest/v1/shopping_items?*", (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    refused++;
    return route.fulfill({ status: 400, json: { message: "refused", code: "22000", details: null, hint: null } });
  });
  const clear = async () => {
    await page.getByTestId("einkaufen-finish").click();
    await page.getByRole("button", { name: "Erledigte löschen und schließen" }).click();
  };
  await clear();
  await expect(page.getByText("Einige Artikel konnten nicht entfernt werden")).toBeVisible();
  expect(refused).toBe(1);
  await expect(page).toHaveURL(/\/einkaufen$/);
  await expect(page.getByTestId("einkaufen-ticked")).toHaveText("1 erledigt");
  await page.unroute("**/rest/v1/shopping_items?*");

  await page.route(/\/(rest\/v1|api\/health)/, (route) => route.abort());
  await clear();
  await expect(page.getByText("Ohne Verbindung bleibt diese Seite offen.", { exact: false })).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/einkaufen$/);
  expect(rows()).toContain("Milch|true");
  await page.unroute(/\/(rest\/v1|api\/health)/);
  await expect.poll(rows, { timeout: 60_000 }).not.toContain("Milch|true");
});

test("opened directly it leads to the big list, and the 'Add item' shortcut to the field", async ({ page }) => {
  await open(page, "/einkaufen?action=add");
  await expect(page.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.getByTestId("einkaufen-finish").click();
  await expect(page).toHaveURL(/\/shopping$/, { timeout: 60_000 });
});
