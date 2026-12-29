import { expect, test } from "@playwright/test";
import { routeSetting } from "./helpers/route-setting";
import { establishSession } from "./session";

const code = process.env.FAMILY_CODE;
test.skip(!code, "Needs a family on the built-in dashboard");

test("Home repacks on resize, late content and widget removal without covering the next row", async ({ page }) => {
  await establishSession(page, code!, "home-grid-packing");
  await page.setViewportSize({ width: 1080, height: 1920 });
  await page.goto("/");
  const grid = page.locator("main .festival-grid");
  await expect(grid).toBeVisible();

  // Fixed content heights make the expected gaps independent of the family's data.
  await page.addStyleTag({ content: ".festival-grid > :not([data-probe]) { display:none !important }" });
  await grid.evaluate(el => {
    for (const height of [80, 200, 240, 40, 120]) {
      const probe = document.createElement("div");
      probe.dataset.probe = "";
      probe.style.height = height + "px";
      if (height === 120) probe.style.gridColumn = "1 / -1";
      el.appendChild(probe);
    }
  });
  const probes = grid.locator("[data-probe]");
  const positions = () => probes.evaluateAll(nodes => nodes.map(node => (node as HTMLElement).offsetTop));
  await expect.poll(positions).toEqual([0, 0, 104, 224, 368]);
  await probes.first().evaluate(el => { el.style.height = "300px"; });
  await expect.poll(positions).toEqual([0, 0, 324, 324, 588]);
  await probes.first().evaluate(el => el.remove());
  await expect.poll(positions).toEqual([0, 0, 224, 288]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(positions).toEqual([0, 216, 472, 528]);
});

test("long appointments fit the agenda and the day strip discloses complete links", async ({ page }) => {
  await establishSession(page, code!, "home-grid-packing");
  await page.setViewportSize({ width: 320, height: 740 });
  const now = Date.now();
  const events = [1, 2, 3].map((n) => ({
    id: `cbccab15-60ec-4cc7-9990-00000000000${n}`,
    title: `Appointment ${n} ${"LongTitle".repeat(12)}`,
    start_at: new Date(now - 60000 * (4 - n)).toISOString(),
    end_at: new Date(now + 3600000).toISOString(),
    all_day: false,
    calendar: { color: "#125854", is_holidays: false, is_waste_collection: false },
  }));
  await page.route("**/rest/v1/events?**", (route) => route.fulfill({ json: events }));
  // The strip stands in the clock block while the day card is switched off.
  await routeSetting(page, "day_card", () => ({ value: { show: false } }));
  await page.goto("/");
  const agenda = page.locator('.festival-grid [data-radix-scroll-area-viewport]').filter({ hasText: "LongTitle" }).first();
  await expect(agenda).toBeVisible();
  const strip = page.locator(".hero-block [role=group]").filter({ hasText: "LongTitle" });
  const more = strip.getByRole("button");
  const links = strip.getByRole("link");
  await expect(links).toHaveCount(1);
  await expect(more).toHaveText("+2");
  await more.click();
  await expect(links).toHaveCount(3);
  await expect(more).toHaveAttribute("aria-expanded", "true");
  for (const event of events) {
    await expect(strip.locator(`a[href="/calendar?event=${event.id}"]`)).toBeVisible();
  }
  await more.click();
  await expect(links).toHaveCount(1);
  for (const width of [320, 390, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => agenda.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect.poll(() => strip.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
});

test.describe("phone with touch input", () => {
  test.use({
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    contextOptions: { reducedMotion: "reduce" },
    serviceWorkers: "block",
  });

  test("the phone offers the right installation for a private board or public demo", async ({ page }) => {
    const config = await page.request.get("/api/demo");
    expect(config.ok()).toBe(true);
    const { code: demoCode } = await config.json();
    await establishSession(page, code!, "home-grid-packing");
    // A cached session only restores cookies, leaving the page at about:blank.
    const origin = new URL(config.url()).origin;
    await page.context().addCookies([{ name: "NEXT_LOCALE", value: "en", url: origin }]);
    if (demoCode) await page.clock.install();
    await page.goto("/");
    const grid = page.locator("main .festival-grid");
    const install = page.locator('main a[href="/einkaufen"]');
    await expect(grid).toBeVisible();
    const notice = page.getByRole("complementary", { name: "Public demo" });
    if (demoCode) {
      await expect(notice.getByRole("link")).toHaveAttribute("href", "https://tiedenwerk.com/install");
      await expect(notice.getByRole("button", { name: "Share" })).toBeVisible();
      // Check beyond the private shopping prompt's two-second timer.
      await page.clock.fastForward(3_000);
      await expect(install).toHaveCount(0);
      await notice.getByRole("button", { name: "Close" }).tap();
      await expect(notice).toHaveCount(0);
      await page.reload();
      await expect(grid).toBeVisible();
      await expect(notice).toHaveCount(0);
      await expect(install).toHaveCount(0);
      return;
    }
    expect(demoCode).toBeNull();
    await expect(notice).toHaveCount(0);
    await expect(install).toBeVisible({ timeout: 12_000 });
    await expect(install.locator("button")).toHaveCount(0);
    const bottom = await grid.evaluate((el) => el.getBoundingClientRect().bottom);
    const box = await install.boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(bottom);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    const dismiss = install.locator("xpath=ancestor::div[button][1]/button");
    await dismiss.tap();
    await expect(install).toHaveCount(0);
    expect((await page.context().cookies()).some((c) =>
      c.name === "shopping-pwa-prompt-dismissed" && c.value === "true",
    )).toBe(true);
  });
});
