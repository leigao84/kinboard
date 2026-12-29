import { expect, test, type Page } from "@playwright/test";
import { establishSession } from "./session";

/**
 * A new page comes once, as a whole, in 0.2 seconds (route-transition.tsx).
 *
 * It used to come twice: the wrapper that faded out already held the new
 * page, so that one flashed up, faded, left the screen empty and was mounted
 * again, and then its header and rows came in one after the other. Read from
 * the page's own frames, because every still picture of it looks right.
 */
const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");
test.use({ locale: "de-DE", serviceWorkers: "block" });

type Frame = { at: number; wrapper: number; opacity: number; top: number };

/** Every frame drawn on `to`, from the first, after a tap on its link in the bar. */
async function change(page: Page, to: string): Promise<Frame[]> {
  const frames = await page.evaluate(async (to) => {
    const wrappers: Element[] = [];
    const out: Frame[] = [];
    type Frame = { at: number; wrapper: number; opacity: number; top: number };
    const link = [...document.querySelectorAll<HTMLAnchorElement>(`a[href="${to}"]`)].find((a) => a.offsetParent)!;
    link.click();
    const start = performance.now();
    let first = 0;
    while (performance.now() - start < 20_000 && (!first || performance.now() - first < 1_500)) {
      await new Promise(requestAnimationFrame);
      const title = document.querySelector("main h1");
      if (location.pathname !== to || !title) continue;
      first ||= performance.now();
      const wrapper = title.closest("main")!.parentElement!;
      if (!wrappers.includes(wrapper)) wrappers.push(wrapper);
      let opacity = 1;
      for (let e: Element | null = title; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
      out.push({ at: performance.now() - first, wrapper: wrappers.indexOf(wrapper), opacity, top: title.getBoundingClientRect().top });
    }
    return out;
  }, to);
  expect(frames.length, `${to} was drawn`).toBeGreaterThan(5);
  return frames;
}

async function start(page: Page, motion: string) {
  await establishSession(page, familyCode!, `page-change-${test.info().project.name}`);
  await page.addInitScript((level) => localStorage.setItem("tiedenwerk_motion", level), motion);
  // Both pages once, so that neither is compiled or read for the first time while it is measured.
  for (const path of ["/shopping", "/todos"]) {
    await expect(async () => {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(new RegExp(`${path}$`));
    }).toPass({ timeout: 90_000 });
    await expect(page.locator("main h1")).toBeVisible({ timeout: 60_000 });
    await page.waitForLoadState("load");
    await page.waitForTimeout(1_500);
  }
  await change(page, "/shopping");
  await change(page, "/todos");
}

test("a new page fades in once and stands still while it does", async ({ page }) => {
  test.setTimeout(180_000);
  await start(page, "auto");
  test.skip((await page.evaluate(() => document.documentElement.dataset.motion)) !== "full", "this browser asks for reduced motion");
  const frames = await change(page, "/shopping");
  expect(Math.max(...frames.map((f) => f.wrapper)), "the page was mounted again").toBe(0);
  const drops = frames.filter((f, i) => i > 0 && f.opacity < frames[i - 1].opacity - 0.02);
  expect(drops, "the page got paler after it had come").toEqual([]);
  expect(Math.max(...frames.map((f) => f.top)) - Math.min(...frames.map((f) => f.top)), "the title moved").toBeLessThanOrEqual(1);
  // 0.2 s, and slack for a busy runner; it took 0.7 before.
  const whole = frames.find((f) => f.opacity > 0.99);
  expect(whole?.at ?? Infinity, "whole after").toBeLessThan(450);
});

for (const motion of ["reduced", "off"]) {
  test(`with Animations on ${motion}, a new page is there at once`, async ({ page }) => {
    test.setTimeout(180_000);
    await start(page, motion);
    const frames = await change(page, "/shopping");
    // The very first frame may still hold the start of the animation.
    expect(frames.slice(1).filter((f) => f.opacity < 0.99)).toEqual([]);
  });
}
