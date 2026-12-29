import { expect, test, type Page } from "@playwright/test";
import { establishSession } from "./session";

/**
 * The navigation bar and "All pages" on screen: the bar never scrolls, the
 * overview has every page, favourites are chosen in it and kept on the device,
 * and an open page that is not a favourite still shows in the bar.
 */
const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");
test.use({ locale: "de-DE", serviceWorkers: "block" });

const WIDE = { bar: "nav.signature-dock" };
const PHONE = { bar: "nav.signature-tabs" };
const SIZES = [
  { name: "wall portrait", width: 1080, height: 1920, pages: 4, ...WIDE },
  { name: "landscape", width: 1920, height: 1080, pages: 6, ...WIDE },
  { name: "small landscape", width: 1366, height: 768, pages: 5, ...WIDE },
  { name: "tablet portrait", width: 768, height: 1024, pages: 4, ...WIDE },
  { name: "phone", width: 390, height: 844, pages: 3, ...PHONE },
  { name: "small phone", width: 320, height: 640, pages: 3, ...PHONE },
];

async function start(page: Page, size: { width: number; height: number }, path = "/settings/navigation") {
  await page.setViewportSize(size);
  await establishSession(page, familyCode!, "nav-overview");
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "de", url: test.info().project.use.baseURL! }]);
  // WebKit finishes the join page's own redirect late and then refuses the next goto: go again.
  await expect(async () => {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  }).toPass({ timeout: 90_000 });
}

const overview = (page: Page) => page.getByTestId("page-overview");
const allPages = (page: Page, bar: string) => page.locator(bar).getByTestId("all-pages");

for (const size of SIZES) {
  test(`${size.name}: the bar fits, and the overview shows every page above it`, async ({ page }) => {
    await start(page, size);
    const bar = page.locator(size.bar);
    await expect(bar.locator('a[href="/calendar"]')).toBeVisible({ timeout: 60_000 });
    // Home and the favourites; on a page that is none of them, that page too (a phone marks "All pages").
    const expected = size.pages + 1 + (size.bar === WIDE.bar ? 1 : 0);
    await expect.poll(() => bar.locator("a").count()).toBeLessThanOrEqual(expected);
    expect(await bar.locator("a").count()).toBeGreaterThanOrEqual(4);
    const facts = await bar.evaluate((nav) => {
      const outer = nav.getBoundingClientRect();
      return {
        inside: outer.left >= 0 && outer.right <= innerWidth,
        cut: [...nav.querySelectorAll("a, button")].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.left < outer.left - 0.5 || r.right > outer.right + 0.5 || r.height < 43.5 || r.width < 43.5;
        }).map((el) => el.textContent),
      };
    });
    expect(facts).toEqual({ inside: true, cut: [] });

    await allPages(page, size.bar).click();
    await expect(overview(page)).toBeVisible();
    await expect(overview(page).getByRole("heading", { name: "Alle Seiten" })).toBeVisible();
    await page.waitForTimeout(700); // the slide-in
    const links = overview(page).getByRole("listitem").getByRole("link");
    expect(await links.count()).toBeGreaterThan(8);
    const sheet = (await overview(page).boundingBox())!;
    const barTop = (await bar.boundingBox())!.y;
    expect(sheet.y).toBeGreaterThanOrEqual(0);
    expect(sheet.y + sheet.height, "the overview ends above the bar").toBeLessThanOrEqual(barTop + 1);
    // Nothing runs out sideways, and the last page can be reached.
    expect(await overview(page).evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(await links.evaluateAll((all) => all.every((el) => el.getBoundingClientRect().height >= 44))).toBe(true);
    await links.last().scrollIntoViewIfNeeded();
    await expect(links.last()).toBeInViewport();

    await page.keyboard.press("Escape");
    await expect(overview(page)).toBeHidden();
    await expect(allPages(page, size.bar)).toBeFocused();
  });
}

test("favourites are chosen with a star, stop at the limit, and stay on this device", async ({ page }) => {
  await start(page, SIZES[0], "/calendar");
  const bar = page.locator(WIDE.bar);
  await allPages(page, WIDE.bar).click();
  await overview(page).getByRole("button", { name: "Favoriten wählen" }).click();
  const star = (name: string) => overview(page).getByRole("button", { name, exact: true });
  await expect(star("Aufgaben")).toHaveAttribute("aria-pressed", "true");
  // Four are chosen: a fifth has to wait for a place.
  await expect(star("Notizen")).toBeDisabled();
  await star("Aufgaben").click();
  await expect(bar.locator('a[href="/todos"]')).toHaveCount(0);
  await star("Notizen").click();
  await expect(bar.locator('a[href="/notes"]')).toBeVisible();
  await expect(star("Aufgaben")).toBeDisabled();
  await overview(page).getByRole("button", { name: "Fertig" }).click();
  await expect(overview(page).getByRole("heading", { name: "Alle Seiten" })).toBeVisible();

  await page.reload();
  await expect(bar.locator('a[href="/notes"]')).toBeVisible({ timeout: 60_000 });
  await expect(bar.locator('a[href="/todos"]')).toHaveCount(0);
});

test("a page that is no favourite stands in the bar while it is open, and the bar works beside the overview", async ({ page }) => {
  await start(page, SIZES[0], "/recipes");
  const bar = page.locator(WIDE.bar);
  await expect(bar.locator('a[href="/recipes"][aria-current="page"]')).toBeVisible({ timeout: 60_000 });
  // The button closes what it opened, and a page in the bar needs one tap.
  await allPages(page, WIDE.bar).click();
  await expect(overview(page)).toBeVisible();
  await allPages(page, WIDE.bar).click();
  await expect(overview(page)).toBeHidden();
  await allPages(page, WIDE.bar).click();
  await expect(overview(page)).toBeVisible();
  await bar.locator('a[href="/calendar"]').click();
  await expect(page).toHaveURL(/\/calendar$/, { timeout: 60_000 });
  await expect(overview(page)).toBeHidden();
  await expect(bar.locator('a[href="/recipes"]')).toHaveCount(0);
});

test("the settings list has the same stars, and the reset forgets them", async ({ page }) => {
  await start(page, SIZES[0]);
  const bar = page.locator(WIDE.bar);
  const star = page.locator("main").getByRole("button", { name: "Kalender in der Leiste" });
  await expect(star).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
  await star.click();
  await expect(bar.locator('a[href="/calendar"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Reihenfolge und Favoriten zurücksetzen" }).click();
  await expect(bar.locator('a[href="/calendar"]')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("tiedenwerk.nav-favourites"))).toBeNull();
});
