import { expect, test } from "@playwright/test";
import { establishSession } from "./session";
import { routeSetting } from "./helpers/route-setting";

const code = process.env.FAMILY_CODE;
test.skip(!code, "Needs a family on the built-in dashboard");
test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
  await establishSession(page, code!, "home-widget-content");
  await routeSetting(page, "widget_visibility", () => ({ value: {
    upcomingEvents: true, tasks: true, shopping: true, birthday: true,
    weather: false, schedule: false, weekOverview: false, mealPlan: false,
    timers: false, media: false, messages: false,
  } }));
  await page.route(/\/rest\/v1\/(events|people|todos|shopping_items|birthdays)\?/, route => route.fulfill({ json: [] }));
});

test("empty lists show one compact message each, with larger text on the wall", async ({ page }) => {
  await page.goto("/");
  const statuses = page.locator(".festival-grid").getByTestId("widget-status");
  await expect(statuses).toHaveCount(4);
  for (const [width, height] of [[320, 844], [1080, 1920]]) {
    await page.setViewportSize({ width, height });
    for (const status of await statuses.all()) {
      await expect(status).toBeVisible();
      await expect(status).not.toBeEmpty();
      expect(await status.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().height <= 88)).toBe(true);
      if (width === 1080) {
        expect(await status.locator("p").evaluate(el => parseFloat(getComputedStyle(el).fontSize)))
          .toBeGreaterThanOrEqual(16);
      }
    }
  }
});

test("long birthday names wrap without pushing the date or countdown off the card", async ({ page }) => {
  const name = "Alexandria-Maximiliane Nordstrand";
  await page.route("**/rest/v1/birthdays?*", route => route.fulfill({
    json: [{ id: "00000000-0000-4000-8000-000000000001", name, date: "1998-09-10", year_known: true }],
  }));
  await page.goto("/");
  const line = page.locator(".festival-grid p").filter({ hasText: name });
  await expect(line).toBeVisible();
  for (const width of [320, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await line.evaluate(el => {
      const card = el.closest(".accent-border-top")!;
      return el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight && card.scrollWidth <= card.clientWidth;
    })).toBe(true);
  }
});
