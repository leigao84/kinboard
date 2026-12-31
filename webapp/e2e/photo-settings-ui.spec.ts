import { expect, test, type Page } from "@playwright/test";
import { establishSession } from "./session";
import { routeSetting } from "./helpers/route-setting";

/*
  Settings → Photos says what is wrong with an Immich connection, which album
  "Automatic" shows, and what leaves the house because of a photo's position.
*/
const code = process.env.FAMILY_CODE ?? "";
test.skip(!code, "Needs a family session");
test.setTimeout(120_000);
test.use({ serviceWorkers: "block", locale: "en-US", viewport: { width: 390, height: 844 } });

const MONTH = new Date().toISOString().slice(0, 7);

async function open(page: Page, source: string, immich: { url: string } | null) {
  await establishSession(page, code, "claude-photo-settings");
  let hits = 0;
  await routeSetting(page, "photo_source", () => {
    hits++;
    return { value: { source } };
  });
  await page.route("**/api/settings?*key=immich*", (route) => (immich ? route.fulfill({ json: { value: immich } }) : route.fulfill({ status: 404, json: {} })));
  await page.goto("/settings/photos", { waitUntil: "domcontentloaded" });
  await expect.poll(() => hits, { timeout: 60_000 }).toBeGreaterThan(0);
}

const album = (id: string, name: string) => ({ id, name, assetCount: 12, thumbnailId: null, shared: false });

test("a refused key is said so, not shown as an empty list; then the month's album is named", async ({ page }) => {
  let reply: { status?: number; json: unknown } = { status: 502, json: { reason: "wrong_key" } };
  await page.route("**/api/immich/albums?*", (route) => route.fulfill(reply));
  await open(page, "immich", { url: "http://immich.test:2283" });
  await expect(page.getByRole("alert").filter({ hasText: "Immich does not accept this API key" })).toBeVisible({ timeout: 60_000 });

  const refresh = page.getByRole("button", { name: "Refresh albums" });
  reply = { json: { albums: [album("a", "Trip")] } };
  await refresh.click();
  await expect(page.getByText(/No album for this month found/)).toContainText(MONTH);
  await expect(page.getByRole("alert").filter({ hasText: "Immich" })).toHaveCount(0);

  reply = { json: { albums: [album("a", "Trip"), album("b", MONTH)] } };
  await refresh.click();
  await expect(page.getByText(`Current month album: ${MONTH} (12 photos)`)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("connecting asks the server, and a wrong key is not saved", async ({ page }) => {
  const asked: unknown[] = [];
  const saved: unknown[] = [];
  await page.route("**/api/immich/test", (route) => {
    asked.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: false, reason: "wrong_key" } });
  });
  await page.route("**/api/settings", (route) => {
    saved.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  await open(page, "immich", null);
  await page.getByRole("button", { name: "Connect to Immich" }).click({ timeout: 60_000 });
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Immich server URL").fill("http://immich.test:2283/");
  await dialog.locator("#immich-api-key").fill("mistyped");
  await dialog.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Immich does not accept this API key");
  expect(asked).toMatchObject([{ url: "http://immich.test:2283", api_key: "mistyped" }]);
  expect(saved).toEqual([]);
});

test("own photos: where positions go is said, with the way to switch it off", async ({ page }) => {
  await routeSetting(page, "screensaver", () => ({ value: { photoPlaceNames: true } }));
  await open(page, "upload", null);
  const notice = page.getByTestId("photo-position-notice");
  await expect(notice).toContainText("map services outside your home", { timeout: 60_000 });
  await notice.getByRole("link").click();
  await expect(page).toHaveURL(/\/settings\/screensaver#photo-place-names$/, { timeout: 60_000 });
  await expect(page.locator("#photo-place-names")).toContainText("Switched off, nothing is sent", { timeout: 60_000 });
  await expect(page.locator("#screensaver-photo-place-names")).toBeChecked();
});

test("Immich: the connected album says where positions go, too", async ({ page }) => {
  await routeSetting(page, "screensaver", () => ({ value: { photoPlaceNames: true } }));
  await page.route("**/api/immich/albums?*", (route) => route.fulfill({ json: { albums: [] } }));
  await open(page, "immich", { url: "http://immich.test:2283" });
  await expect(page.getByTestId("photo-position-notice")).toContainText("map services outside your home", { timeout: 60_000 });
});

test("own photos: place names are off until asked for, and a display copy is what is kept", async ({ page }) => {
  await routeSetting(page, "screensaver", () => ({ value: {} }));
  await open(page, "upload", null);
  await expect(page.getByTestId("photo-place-names-off")).toContainText("stay on this server", { timeout: 60_000 });
  await expect(page.getByTestId("photo-display-copy")).toContainText("not the original file");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByTestId("photo-place-names-off").getByRole("link").click();
  await expect(page.locator("#screensaver-photo-place-names")).not.toBeChecked({ timeout: 60_000 });
});
