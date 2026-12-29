import { test, expect, type Page } from "@playwright/test";
import { a11yFamily } from "./helpers/a11y";
import { deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { establishSession } from "./session";
import { SCREENSAVER_PANEL_RGB, SCREENSAVER_PANEL_TEXT_RGB } from "../src/types/screensaver";

/**
 * Settings → Screensaver → Panel opacity, colour and text colour, all the way
 * to the wall: what is chosen in Settings is what every panel of the
 * screensaver is filled and written with. The values each setting may take
 * are in screensaver-opacity.spec.ts and screensaver-panel-color.spec.ts.
 * Needs FAMILY_CODE and a running stack.
 */
test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE and a running stack");
test.use({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block", locale: "en-US" });
test.describe.configure({ mode: "default" });

const PREFIX = "e2e-screensaver-panels-";
let family: OwnFamily;
test.beforeAll(() => {
  family = a11yFamily(PREFIX);
});
test.afterAll(() => {
  if (family) deleteOwnFamilies(PREFIX);
});

const NEWS = { title: "Panel probe", link: "https://example.org/news/panel", pubDate: new Date().toUTCString(), description: "Probe.", category: "Local", source: "e2e", sourceName: "E2E" };

/** Fill and writing of every panel on the screensaver, each once. */
async function panels(page: Page) {
  await page.locator("#screensaver-preview").click();
  await expect(page.getByTestId("screensaver-clock-digits")).toBeVisible({ timeout: 20_000 });
  const all = page.locator(".screensaver-panel").filter({ visible: true });
  await expect(all.filter({ hasText: "Swimming" }).first()).toBeVisible({ timeout: 20_000 });
  await expect(all.filter({ hasText: NEWS.title }).first()).toBeVisible();
  const seen = await all.evaluateAll((found) => ({
    fills: [...new Set(found.map((el) => getComputedStyle(el).backgroundColor))],
    writing: [...new Set(found.map((el) => getComputedStyle(el.querySelector(".panel-fg") ?? el).color))],
  }));
  await page.locator("body").press("Shift");
  await expect(page.getByTestId("screensaver-clock-digits")).toHaveCount(0);
  return seen;
}
const css = (rgb: string, alpha?: number) => (alpha === undefined ? `rgb(${rgb.replaceAll(" ", ", ")})` : `rgba(${rgb.replaceAll(" ", ", ")}, ${alpha})`);

test("what Settings says is what every panel looks like", async ({ page }) => {
  test.setTimeout(180_000);
  await page.route(/\/api\/news(\?|$)/, (route) => route.fulfill({ json: { news: [NEWS] } }));
  await establishSession(page, family.joinCode, "claude-screensaver-panels");
  await page.goto("/settings/screensaver", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#screensaver-preview")).toBeVisible({ timeout: 60_000 });

  // As it comes: black at 70 %, white writing.
  expect(await panels(page)).toEqual({ fills: [css(SCREENSAVER_PANEL_RGB.black, 0.7)], writing: [css(SCREENSAVER_PANEL_TEXT_RGB.white)] });

  // A light panel takes black writing by itself, and one step of the slider is five percent.
  const saved = () => page.waitForResponse((r) => /settings/.test(r.url()) && r.request().method() !== "GET" && r.ok());
  await Promise.all([saved(), page.getByRole("radio", { name: "Silver" }).click()]);
  await expect(page.getByRole("radio", { name: "Silver" })).toBeChecked();
  const slider = page.getByRole("slider", { name: "Panel opacity" });
  await expect(slider).toBeEnabled();
  await Promise.all([saved(), slider.press("ArrowLeft")]);
  await expect(page.locator("#panel-opacity")).toContainText("65%");
  expect(await panels(page)).toEqual({ fills: [css(SCREENSAVER_PANEL_RGB.silver, 0.65)], writing: [css(SCREENSAVER_PANEL_TEXT_RGB.black)] });

  // The writing picked by hand wins, and all three are still there after a reload.
  await Promise.all([saved(), page.getByTestId("screensaver-panel-text-color-white").click()]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("screensaver-panel-text-color-white")).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
  expect(await panels(page)).toEqual({ fills: [css(SCREENSAVER_PANEL_RGB.silver, 0.65)], writing: [css(SCREENSAVER_PANEL_TEXT_RGB.white)] });
});
