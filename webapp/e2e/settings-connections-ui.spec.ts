import { expect, test } from "@playwright/test";
import { establishSession } from "./session";
import { routeSetting } from "./helpers/route-setting";

const code = process.env.FAMILY_CODE;
test.skip(!code, "Needs a family session");
test.use({ serviceWorkers: "block", locale: "de-DE", viewport: { width: 320, height: 844 } });

test("the legacy Tesla link reaches vehicles and the chosen driver is announced", async ({ page }) => {
  await establishSession(page, code!, "vehicle-driver");
  await page.goto("/settings/tesla");
  await expect(page).toHaveURL(/\/settings\/vehicles$/);
  await page.locator('main a[href="/settings/vehicles/new"]').first().click();
  const options = page.locator("fieldset button");
  await expect(options).toHaveCount(2);
  for (const index of [1, 0]) {
    await options.nth(index).click();
    await expect(options.nth(index)).toHaveAttribute("aria-pressed", "true");
    await expect(options.nth(1 - index)).toHaveAttribute("aria-pressed", "false");
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("Bring shows the selected list and names each sync switch on a phone", async ({ page }) => {
  await establishSession(page, code!, "bring-controls");
  const name = "Wocheneinkauf für die ganze Familie";
  const value = {
    credentials: { uuid: "demo", email: "familie@example.org" },
    selectedListId: "demo", autoSync: true, twoWaySync: false, syncCategories: true,
  };
  await routeSetting(page, "bring_settings", () => ({ value }));
  await page.route("**/api/bring/lists?*", route =>
    route.fulfill({ json: [{ id: "demo", name }] }));
  await page.route("**/api/bring/items?*", route =>
    route.fulfill({ json: { items: [], recentItems: [] } }));
  await page.goto("/settings/bring");
  const address = page.getByText(value.credentials.email);
  await expect(address).toBeVisible();
  expect(await address.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const picker = page.locator("#active-list").getByRole("combobox");
  await expect(picker).toContainText(name);
  const controls = page.locator("#sync-settings").getByRole("switch");
  await expect(controls).toHaveCount(3);
  for (const control of await controls.all()) {
    await expect(control).toHaveAccessibleName(/.+/);
    await expect(control).toHaveAccessibleDescription(/.+/);
  }
  await expect(controls.nth(1)).not.toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("the catalogue keeps both header actions inside the phone viewport", async ({ page }) => {
  await establishSession(page, code!, "catalogue-buttons");
  await page.route("**/api/homeassistant?*", route =>
    route.fulfill({ json: { url: "https://example.invalid", access_token: "demo" } }));
  await page.route("**/api/homeassistant/states?*", route => route.fulfill({ json: { entities: [] } }));
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "de", url: new URL(page.url()).origin }]);
  await page.goto("/settings/catalogue");
  const actions = page.locator("main button").filter({ hasText: /Räume aus Home Assistant übernehmen|Gerät hinzufügen/ });
  await expect(actions.first()).toContainText("Räume aus Home Assistant übernehmen");
  await page.evaluate(() => document.fonts.ready);
  for (const action of await actions.all()) {
    await expect(action).toBeInViewport({ ratio: 1 });
  }
});
