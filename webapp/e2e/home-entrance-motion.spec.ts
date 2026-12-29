import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "child_process";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * Home's cards are where they belong from their first frame, whatever the
 * Animations setting says: Home comes in with one fade, like every page
 * (route-transition.tsx). Its cards used to rise into place one after the
 * other, up to a second after the page, and on Reduced they were held 20px
 * low for half a second and then jumped.
 *
 * Measured from the page's own frames: from the first script on the page,
 * every animation frame records, for each card on Home's grid, how far its
 * drawn box is from its place in the layout (offsetTop/offsetHeight, which
 * transforms don't touch). Needs FAMILY_CODE and a running stack.
 */
const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");

const deviceFor = (project: string) => `home-entrance-${project}`;

test.afterAll(({}, testInfo) => {
  execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c",
      `DELETE FROM devices WHERE hardware_id = 'e2e-${deviceFor(testInfo.project.name)}'`],
    { encoding: "utf8" },
  );
});

/**
 * The most any card was drawn away from its place, in px: recorded from the
 * page's first frame until `settle` ms after Home has loaded.
 */
async function displacementOnHome(page: Page, motion: "reduced" | "auto", settle: number) {
  await page.addInitScript(
    (level) => {
      try {
        if (level === "auto") localStorage.removeItem("tiedenwerk_motion");
        else localStorage.setItem("tiedenwerk_motion", level);
      } catch {
        // no storage: the test fails on the level check below
      }
      const w = window as unknown as { __entrance: { max: number; cards: number; worst: string; stop: boolean } };
      w.__entrance = { max: 0, cards: 0, worst: "", stop: false };
      const frame = () => {
        const cards = Array.from(document.querySelectorAll<HTMLElement>(".festival-grid > :not(button)"));
        w.__entrance.cards = Math.max(w.__entrance.cards, cards.length);
        for (const card of cards) {
          if (card.offsetHeight === 0) continue;
          let top = 0;
          for (let e: HTMLElement | null = card; e; e = e.offsetParent as HTMLElement | null) top += e.offsetTop;
          const r = card.getBoundingClientRect();
          const off = Math.max(Math.abs(r.top + window.scrollY - top), Math.abs(r.height - card.offsetHeight));
          if (off > w.__entrance.max) {
            w.__entrance.max = off;
            w.__entrance.worst = `${(card.textContent ?? "").trim().slice(0, 30)} ${getComputedStyle(card).transform}`;
          }
        }
        if (!w.__entrance.stop) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    },
    motion,
  );
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".festival-grid > :not(button)").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-testid=day-card-body]:not([aria-busy])")).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(settle);
  return page.evaluate(() => {
    const e = (window as unknown as { __entrance: { max: number; cards: number; worst: string; stop: boolean } }).__entrance;
    e.stop = true;
    return { max: e.max, cards: e.cards, worst: e.worst };
  });
}

for (const motion of ["reduced", "auto"] as const) {
  test(`with Animations on ${motion}, Home's cards stand in their place from the first frame`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await establishSession(page, familyCode!, deviceFor(testInfo.project.name));
    const seen = await displacementOnHome(page, motion, 2_500);
    expect(seen.cards, "cards on Home").toBeGreaterThan(2);
    // offsetTop and offsetHeight are whole pixels and the drawn box is not, so
    // a card standing still can read up to a pixel off. A card held low read 20.
    expect(seen.max, `the card drawn furthest from its place: ${seen.worst}`).toBeLessThanOrEqual(2);
  });
}
