import { expect, test } from "@playwright/test";
import { execFileSync } from "child_process";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * A device running the desktop app reports the app's version, and Settings ->
 * Devices shows it with the release it lacks: a wall screen that stopped
 * updating is visible from any other screen. Needs FAMILY_CODE.
 */
const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");
// The release is stubbed; a service worker would answer before page.route.
test.use({ serviceWorkers: "block" });
const DEVICE = "claude-desktop-app-version";

const psql = (sql: string) =>
  execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", sql],
    { encoding: "utf8" },
  ).trim();

test.afterAll(() => {
  if (familyCode) psql(`DELETE FROM devices WHERE hardware_id LIKE 'e2e-${DEVICE}%'`);
});

test("the app's version reaches the device list, with the release it lacks", async ({ page }) => {
  test.setTimeout(180_000); // a dev server compiles the pages first
  let asked = 0;
  await page.route("**/api/version-check", (route) => {
    asked++;
    return route.fulfill({
      json: { current: "1.52.0", latest: "v1.52.0", releaseUrl: null, publishedAt: null, updateAvailable: false, fetchedAt: "" },
    });
  });
  await establishSession(page, familyCode!, DEVICE);
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "en", url: test.info().project.use.baseURL! }]);
  // The app's bridge, as its injected script leaves it: refused at first, as
  // while the page load is still being checked.
  await page.addInitScript(() => {
    let calls = 0;
    window.__TIEDENWERK_DESKTOP__ = {
      hello: async () => {
        if (calls++ === 0) throw "not-verified";
        return { version: "1.51.0", capabilities: [], kiosk_supported: false };
      },
      setMode: async () => {},
      setZoom: async () => {},
      reload: async () => {},
    };
  });

  await page.goto("/settings/devices", { waitUntil: "domcontentloaded" });
  const row = page.locator("[data-device-id]").filter({ hasText: "This device" });
  await expect(row.getByTestId("device-app-version")).toHaveText(
    "Desktop app 1.51.0. Version 1.52.0 is out and not installed here yet",
    { timeout: 120_000 },
  );
  expect(asked).toBeGreaterThan(0);
  const id = await row.getAttribute("data-device-id");
  expect(psql(`SELECT user_agent FROM devices WHERE id = '${id}'`)).toMatch(/^Mozilla.* TiedenwerkDesktop\/1\.51\.0$/);
});

test("an update that failed on the app is said in the device list, and goes when the app has moved on", async ({ page }) => {
  test.setTimeout(180_000);
  await page.route("**/api/version-check", (route) =>
    route.fulfill({
      json: { current: "1.52.0", latest: "v1.52.0", releaseUrl: null, publishedAt: null, updateAvailable: false, fetchedAt: "" },
    }));
  await establishSession(page, familyCode!, `${DEVICE}-failed`);
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "en", url: test.info().project.use.baseURL! }]);
  await page.addInitScript(() => {
    const hello = { version: "1.51.0", update_failed: "1.52.0" as string | null, capabilities: [], kiosk_supported: false };
    if (sessionStorage.getItem("claude-updated")) Object.assign(hello, { version: "1.52.0", update_failed: null });
    window.__TIEDENWERK_DESKTOP__ = { hello: async () => hello, setMode: async () => {}, setZoom: async () => {}, reload: async () => {} };
  });
  await page.goto("/settings/devices", { waitUntil: "domcontentloaded" });
  const line = page.locator("[data-device-id]").filter({ hasText: "This device" }).getByTestId("device-app-version");
  await expect(line).toContainText("Desktop app 1.51.0. The update to 1.52.0 didn’t work", { timeout: 120_000 });
  await page.evaluate(() => sessionStorage.setItem("claude-updated", "1"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(line).toHaveText("Desktop app 1.52.0", { timeout: 60_000 });
});
