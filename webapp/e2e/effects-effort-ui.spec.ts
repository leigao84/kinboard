import { test, expect, type Page } from "@playwright/test";
import { createThrowawayFamily, deleteThrowawayFamily, gotoAfterJoin } from "./throwaway-family";

/**
 * A browser whose pictures come late, on the real Home: the snow gets
 * thinner without starting again, the device remembers it, Settings says so
 * and gives the full effects back; and the last step is a picture that
 * stands still. When a device counts as slow: effects-effort.spec.ts.
 */
const FAMILY_CODE = process.env.FAMILY_CODE ?? "";
const KEY = "tiedenwerk_effects";

const kept = (page: Page) => page.evaluate((key) => localStorage.getItem(key), KEY);
const makeSlow = (page: Page, slow: boolean) =>
  page.evaluate((slow) => {
    // Kept for the tab as well: the page loads itself again now and then.
    sessionStorage.setItem("slow", slow ? "1" : "");
    (window as unknown as { slow?: boolean }).slow = slow;
  }, slow);
/** The snow's canvas as a picture. */
const picture = (page: Page) => page.getByTestId("weather-effects-motion").evaluate((canvas) => (canvas as HTMLCanvasElement).toDataURL());
const blank = (page: Page) =>
  page.getByTestId("weather-effects-motion").evaluate((canvas) => {
    const { width, height } = canvas as HTMLCanvasElement;
    const empty = document.createElement("canvas");
    Object.assign(empty, { width, height });
    return empty.toDataURL();
  });

test.describe("a device that cannot keep up", () => {
  test.skip(!FAMILY_CODE, "needs a running stack");
  test.skip(({ browserName, isMobile }) => browserName !== "chromium" || !!isMobile, "one browser is enough: the measuring is the same everywhere");
  test.use({ serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  test.describe.configure({ timeout: 240_000 });

  test("steps down by itself, says so in Settings, and shows full effects again when asked", async ({ page, baseURL }) => {
    // Every frame takes 70 ms while `slow` is set.
    await page.addInitScript(() => {
      const w = window as unknown as { slow?: boolean };
      w.slow = sessionStorage.getItem("slow") === "1";
      const burn = () => {
        const until = performance.now() + (w.slow ? 70 : 0);
        while (performance.now() < until);
        requestAnimationFrame(burn);
      };
      requestAnimationFrame(burn);
    });
    await page.context().addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL ?? "http://localhost:3000" }]);
    await page.goto("/join", { waitUntil: "domcontentloaded" });
    const name = `probe-family-effort-${Date.now()}`;
    const familyId = await createThrowawayFamily(page, name);
    try {
      await gotoAfterJoin(page, "/?weather-preview=snow");
      const canvas = page.getByTestId("weather-effects-motion");
      await expect(canvas).toHaveCount(1, { timeout: 60_000 });
      await makeSlow(page, true);
      // Past the moment after a join in which the app opens the address once more.
      await page.waitForTimeout(6_000);
      await expect(canvas).toHaveCount(1, { timeout: 60_000 });
      await canvas.evaluate((el) => el.setAttribute("data-first", ""));
      expect(await kept(page)).toBeNull();
      await expect.poll(() => kept(page), { timeout: 60_000 }).toBe("1");
      await makeSlow(page, false);
      // The scene went on: its canvas is the one from before.
      await expect(page.locator('[data-testid="weather-effects-motion"][data-first]')).toHaveCount(1);

      await page.goto("/settings/theme", { waitUntil: "domcontentloaded" });
      const note = page.getByTestId("effects-effort");
      await expect(note).toContainText("fewer flakes", { timeout: 60_000 });
      await note.getByRole("button", { name: "Show full effects" }).click();
      await expect(note).toContainText("always shows full effects");
      expect(await kept(page)).toBe("full");

      // The last step, remembered from an earlier day: snow on the screen, and not a flake of it moves.
      await page.evaluate((key) => localStorage.setItem(key, "3"), KEY);
      await page.goto("/?weather-preview=snow", { waitUntil: "domcontentloaded" });
      await expect(canvas).toHaveCount(1, { timeout: 60_000 });
      await expect.poll(async () => (await picture(page)) !== (await blank(page)), { timeout: 15_000 }).toBe(true);
      const still = await picture(page);
      await page.waitForTimeout(1_500);
      expect(await picture(page)).toBe(still);
      // The size of the screen changes: the picture is drawn again, not lost.
      await page.setViewportSize({ width: 1000, height: 900 });
      await expect.poll(async () => (await picture(page)) !== (await blank(page)), { timeout: 5_000 }).toBe(true);
    } finally {
      await deleteThrowawayFamily(page, familyId, name);
    }
  });
});
