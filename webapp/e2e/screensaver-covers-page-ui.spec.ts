import { expect, test } from "@playwright/test";
import { establishSession } from "./session";
import { gotoAfterJoin } from "./throwaway-family";

/**
 * Home under the screensaver on a wall screen: not painted, but still laid
 * out, so on wake everything is where it was. A computer's stays as it is. Needs the stack (FAMILY_CODE)
 * and a dev server (PLAYWRIGHT_BASE_URL).
 */

const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode || !process.env.PLAYWRIGHT_BASE_URL, "needs FAMILY_CODE, PLAYWRIGHT_BASE_URL and a running stack");
test.use({ viewport: { width: 1080, height: 1920 }, serviceWorkers: "block" });

test("a wall screen's Home is not painted under the screensaver, and stays laid out", async ({ page }) => {
  test.setTimeout(120_000);
  await establishSession(page, familyCode!, "claude-e2e-screensaver-covers");
  await gotoAfterJoin(page, "/");
  const main = page.locator("main");
  await expect(main).toBeVisible({ timeout: 60_000 });
  const opacity = () => main.evaluate((el) => getComputedStyle(el).opacity);
  const saver = page.getByTestId("screensaver-clock-digits");
  const cover = () => page.evaluate(() => window.dispatchEvent(new CustomEvent("tiedenwerk:preview-screensaver")));

  // A computer keeps its page: somebody may be typing there.
  await page.evaluate(() => document.documentElement.removeAttribute("data-kiosk"));
  await cover();
  await expect(saver).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  expect(await opacity()).toBe("1");
  await page.locator("body").press("Shift");
  await expect(saver).toHaveCount(0);

  await page.evaluate(() => document.documentElement.setAttribute("data-kiosk", "true"));
  await cover();
  await expect(saver).toBeVisible({ timeout: 20_000 });
  await expect.poll(opacity).toBe("0");
  // Laid out exactly as when it shows, so nothing measures itself wrong meanwhile.
  const [hidden, shown] = await main.evaluate((el: HTMLElement) => {
    const boxes = () => [...el.querySelectorAll("*")].map((e) => Object.values(e.getBoundingClientRect().toJSON()).join()).join(" ");
    const covered = boxes();
    el.style.cssText = "opacity: 1; transition: none";
    const open = boxes();
    el.style.cssText = "";
    return [covered, open];
  });
  expect(hidden).toBe(shown);
  await page.locator("body").press("Shift");
  await expect(saver).toHaveCount(0);
  expect(await opacity()).toBe("1");
});

for (const motion of ["auto", "reduced", "off"]) {
  test(`all of the page is back at once on wake (animations: ${motion})`, async ({ page }) => {
    test.setTimeout(120_000);
    await establishSession(page, familyCode!, "claude-e2e-screensaver-covers");
    await page.addInitScript((m) => localStorage.setItem("tiedenwerk_motion", m), motion);
    await gotoAfterJoin(page, "/");
    const main = page.locator("main");
    await expect(main).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("html")).toHaveAttribute("data-motion", motion === "auto" ? "full" : motion);
    const saver = page.getByTestId("screensaver-clock-digits");
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-kiosk", "true");
      window.dispatchEvent(new CustomEvent("tiedenwerk:preview-screensaver"));
    });
    await expect(saver).toBeVisible({ timeout: 20_000 });
    // Nested as deep as a card's text can be, whatever this family has on Home;
    // put back if the page replaced its <main> after loading.
    const painted = () =>
      page.evaluate(() => {
        let deep = document.getElementById("claude-deep");
        if (!deep) {
          deep = document.querySelector("main")!;
          for (let i = 0; i < 20; i++) deep = deep.appendChild(document.createElement("div"));
          deep.id = "claude-deep";
          deep.textContent = "deep";
        }
        return deep.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      });
    await expect.poll(painted).toBe(false);

    // The frames from the saver's going to the deepest text showing.
    const frames = page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const deep = document.getElementById("claude-deep")!;
          new MutationObserver((_, seen) => {
            if (document.documentElement.hasAttribute("data-screensaver")) return;
            seen.disconnect();
            let n = 0;
            const look = () => {
              if (n >= 120 || deep.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return resolve(n);
              n++;
              requestAnimationFrame(look);
            };
            look();
          }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-screensaver"] });
        }),
    );
    await page.locator("body").press("Shift");
    expect(await frames).toBeLessThanOrEqual(2);
  });
}
