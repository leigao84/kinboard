import { expect, test, type Page } from "@playwright/test";
import { establishSession } from "./session";
import { routeSetting } from "./helpers/route-setting";

/**
 * What a screen shows when a setting cannot be read (#904): that it could not,
 * with a retry, and no control that would save a default over the stored value.
 * Every answer about settings is stubbed and every write caught, so the
 * family's own settings are neither needed nor changed.
 * SETTINGS_FAILURE_SHOTS=<dir> saves a screenshot of each state.
 */
const code = process.env.FAMILY_CODE;
const SHOTS = process.env.SETTINGS_FAILURE_SHOTS;
test.skip(!code, "Needs a family session");
test.use({ serviceWorkers: "block", locale: "en-US" });
test.describe.configure({ timeout: 120_000 });

const NOT_LOADED = "Your settings couldn't be loaded";

async function start(page: Page) {
  await establishSession(page, code!, "claude-settings-failure");
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "en", url: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000" }]);
  const writes: string[] = [];
  await page.route("**/api/settings", (route) => {
    writes.push(route.request().postData() ?? "");
    return route.fulfill({ json: {} });
  });
  return writes;
}

/** The app replaces the URL with itself after a load; WebKit does it late enough to interrupt the next goto. */
async function open(page: Page, url: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      return;
    } catch (err) {
      if (attempt >= 4 || !/interrupted by another navigation/i.test(String(err))) throw err;
      await page.waitForLoadState("domcontentloaded").catch(() => undefined);
    }
  }
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png` });
}

const PAGES = [
  { path: "plugins", keys: ["enabled_plugins"], control: "#plugin-games" },
  { path: "news", keys: ["news_sources", "news_custom_feeds"], control: "[id^=news-source-]" },
  { path: "screensaver", keys: ["screensaver"], control: "#screensaver-preview" },
  { path: "widgets", keys: ["widget_visibility"], control: "main ul [role=switch], main li [role=switch]" },
];

for (const { path, keys, control } of PAGES) {
  test(`${path}: no controls and a retry after a failed load, the controls once it loads`, async ({ page }) => {
    const writes = await start(page);
    let down = true;
    let hits = 0;
    for (const key of keys) {
      await routeSetting(page, key, () => {
        hits++;
        return down ? "failed" : "missing";
      });
    }
    await open(page, `/settings/${path}`);
    // Three quiet retries first.
    const alert = page.locator("main").getByRole("alert").filter({ hasText: NOT_LOADED });
    await expect(alert).toBeVisible({ timeout: 60_000 });
    expect(hits).toBeGreaterThan(0);
    await expect(page.locator(control)).toHaveCount(0);
    // Online: Linux WebKit says otherwise, and the live connection knows better.
    await expect(page.getByText("Offline: changes are not saved")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await shot(page, path);

    // The button asks again; once the setting can be read, the controls are back.
    const before = hits;
    await alert.getByRole("button").click();
    await expect.poll(() => hits).toBeGreaterThan(before);
    down = false;
    await expect(page.locator(control).first()).toBeVisible({ timeout: 30_000 });
    expect(writes).toEqual([]);
  });
}

test("cameras: a failed load is not an empty list", async ({ page }) => {
  const writes = await start(page);
  await page.route("**/api/settings?*key=cameras*", (route) => route.fulfill({ status: 500, json: { error: "down" } }));
  await open(page, "/settings/cameras");
  await expect(page.locator("main").getByRole("alert").filter({ hasText: NOT_LOADED })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: /add.*camera/i })).toHaveCount(0);
  await shot(page, "cameras");
  expect(writes).toEqual([]);
});

test("Home Assistant: saved but not answering shows as that, on its page and on the settings index", async ({ page }) => {
  await start(page);
  await page.route("**/api/settings?*key=home_assistant*", (route) =>
    route.fulfill({ json: { value: { url: "http://homeassistant.invalid:8123", access_token: "__secret_stored__" } } }));
  let hits = 0;
  await page.route("**/api/homeassistant?*", (route) => {
    hits++;
    return route.fulfill({ status: 502, json: { error: "unreachable" } });
  });
  await open(page, "/settings/homeassistant");
  await expect(page.getByText("Home Assistant isn't answering")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Connected", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Disconnect" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const before = hits;
  await shot(page, "homeassistant");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => hits).toBeGreaterThan(before);

  await open(page, "/settings#diagnostics");
  await expect(page.getByText("Not reachable", { exact: true }).first()).toBeAttached({ timeout: 60_000 });
});

test("people: a save made offline fails with a message instead of hanging", async ({ page, context }) => {
  await start(page);
  await open(page, "/settings/people");
  await page.getByRole("button", { name: /add/i }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input:not([type=file])").first().fill("claude-offline");
  await context.setOffline(true);
  await dialog.getByRole("button", { name: /^(add|save)/i }).last().click();
  await expect(page.locator("[data-sonner-toast]").first()).toBeVisible({ timeout: 5_000 });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeEnabled();
  await shot(page, "people-offline");
});
