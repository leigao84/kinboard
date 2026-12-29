import { test, expect, type Page } from "@playwright/test";
import { establishSession } from "./session";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";

/**
 * The navigation bars come with the pages that show them
 * (components/with-navigation.tsx): they are there however such a page is
 * reached, one without them never shows them, and what the rest of the shell
 * fetches after the page works on all of them. Needs FAMILY_CODE and a
 * running stack.
 */
test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE and a running stack");
test.use({ serviceWorkers: "block", locale: "en-US" });
test.describe.configure({ mode: "default" });

const PREFIX = "e2e-shell-by-page-";
let family: OwnFamily;
test.beforeAll(() => {
  family = createOwnFamily(PREFIX);
});
test.afterAll(() => {
  if (family) deleteOwnFamilies(PREFIX);
});

const bars = (page: Page) => page.locator("[data-nav-bar]").filter({ visible: true });

test("from the shopping app into the family's pages: the bars arrive with them, and go again", async ({ page }) => {
  test.setTimeout(180_000);
  await establishSession(page, family.joinCode, "claude-shell-by-page");
  await page.goto("/einkaufen", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("einkaufen-header")).toBeVisible({ timeout: 60_000 });
  // The app moves to the same address once more shortly after a load.
  await page.waitForTimeout(3_000);
  await expect(bars(page)).toHaveCount(0);
  await page.evaluate(() => void ((window as unknown as { sameDocument: boolean }).sameDocument = true));
  await page.getByTestId("einkaufen-header").getByRole("link").click();
  await expect(bars(page)).toBeVisible({ timeout: 60_000 });
  await page.goBack();
  await expect(page.getByTestId("einkaufen-header")).toBeVisible({ timeout: 60_000 });
  await expect(bars(page)).toHaveCount(0);
  // All of it without a page load, which would have hidden a bar that never came.
  expect(await page.evaluate(() => (window as unknown as { sameDocument?: boolean }).sameDocument)).toBe(true);
});

test("an address that does not exist has the bars too, to get away from it", async ({ page }) => {
  test.setTimeout(120_000);
  await establishSession(page, family.joinCode, "claude-shell-by-page");
  await page.goto("/no-such-page", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("404")).toBeVisible({ timeout: 60_000 });
  await expect(bars(page)).toBeVisible({ timeout: 30_000 });
});

test("the keyboard help opens in the shopping app as on any page", async ({ page }) => {
  test.setTimeout(120_000);
  await establishSession(page, family.joinCode, "claude-shell-by-page");
  await page.goto("/einkaufen", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("einkaufen-header")).toBeVisible({ timeout: 60_000 });
  await expect(async () => {
    await page.locator("body").press("?");
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
});
