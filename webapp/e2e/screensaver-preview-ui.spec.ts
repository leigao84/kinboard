import { expect, test } from "@playwright/test";
import { establishSession } from "./session";
import { routeSetting } from "./helpers/route-setting";

/**
 * Settings → Screensaver → Preview: the screensaver comes up at once on this
 * screen and ends the way waking from the real one does — a key or a touch
 * ends it, but a tap on a news item opens the news window and keeps it up
 * (data-no-wake, wakesScreen). Needs the stack (FAMILY_CODE) and a dev server
 * (PLAYWRIGHT_BASE_URL); news is stubbed.
 */

const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode || !process.env.PLAYWRIGHT_BASE_URL, "needs FAMILY_CODE, PLAYWRIGHT_BASE_URL and a running stack");
test.use({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });

const TITLE = "Preview probe headline";

test("the preview shows the screensaver, a news tap keeps it, a key ends it", async ({ page }) => {
  test.setTimeout(120_000);
  await page.route(/\/api\/news(\?|$)/, (route) =>
    route.fulfill({
      json: {
        news: [{ title: TITLE, link: "https://example.org/news/preview", pubDate: new Date().toUTCString(), description: "Probe.", category: "Lokal", source: "e2e", sourceName: "E2E" }],
      },
    }),
  );
  await establishSession(page, familyCode!, "e2e-screensaver-preview");
  await page.goto("/settings/screensaver", { waitUntil: "domcontentloaded" });
  const button = page.locator("#screensaver-preview");
  await expect(button).toBeVisible({ timeout: 60_000 });
  const clock = page.getByTestId("screensaver-clock-digits");
  await expect(clock).toHaveCount(0);

  await button.click();
  await expect(clock).toBeVisible({ timeout: 15_000 });

  // A tap on a news item opens it and leaves the preview up.
  await page.getByRole("button", { name: new RegExp(TITLE) }).filter({ visible: true }).first().click();
  const dialog = page.getByRole("dialog", { name: TITLE });
  await expect(dialog).toBeVisible();
  await expect(clock).toBeVisible();
  await dialog.click({ position: { x: 8, y: 8 } });
  await expect(dialog).toHaveCount(0);
  await expect(clock).toBeVisible();

  // A key ends it, like waking from the real one.
  await page.locator("body").press("a");
  await expect(clock).toHaveCount(0);
  await expect(button).toBeVisible();
});

test("on a narrow phone the first headline clears the wake hint and remains readable during photo rotation", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await routeSetting(page, "photo_source", () => ({ value: { source: "upload" } }));
  await routeSetting(page, "screensaver", () => ({ value: { showNews: true, photoRotationInterval: 5 } }));
  await page.route("**/api/photos?*", route => route.fulfill({
    json: {
      photos: ["linen", "moor"].map(id => ({ id, url: `/brand/contours-${id}.svg`, width: 320, height: 240 })),
      total: 2,
    },
  }));
  await page.route("**/api/news?*", route => route.fulfill({
    json: { news: [1, 2, 3].map(id => ({
      title: `${TITLE} ${id}`, link: `https://example.org/news/${id}`, category: "Lokal",
      source: "e2e", sourceName: "E2E", pubDate: new Date().toUTCString(),
    })) },
  }));
  await establishSession(page, familyCode!, "idle-phone-rotation");
  await page.goto("/settings/screensaver", { waitUntil: "domcontentloaded" });
  await page.locator("#screensaver-preview").click();
  const first = page.locator(".screensaver-photo-in");
  await expect(first).toBeVisible({ timeout: 15_000 });
  await first.evaluate(img => img.setAttribute("data-first-frame", ""));
  await expect(page.locator(".screensaver-photo-out[data-first-frame]")).toHaveCount(1, { timeout: 15_000 });
  const news = page.locator('[data-saver-block="news"]');
  await expect(news.getByRole("button").first()).toBeInViewport({ ratio: 0.99 });
  const hint = await page.getByTestId("screensaver-touch-hint").boundingBox();
  const block = await news.boundingBox();
  expect(hint!.y + hint!.height).toBeLessThanOrEqual(block!.y);
});
