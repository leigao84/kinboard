import { expect, test } from "@playwright/test";
import { establishSession } from "./session";

const code = process.env.FAMILY_CODE;
test.skip(!code, "Needs a family session");
test.use({ serviceWorkers: "block", locale: "de-DE", viewport: { width: 320, height: 760 } });

test("keyboard source filters and trimmed search work together on narrow screens", async ({ page }) => {
  await establishSession(page, code!, "News layout");
  const news = ["Sternwarte", "Museum", "Sternwarte im Wald"].map((title, i) => ({
    title, source: i === 2 ? "natur" : "wissen", sourceName: i === 2 ? "Natur" : "Wissen",
    link: "https://example.invalid/" + i, pubDate: new Date().toISOString(),
  }));
  await page.route("**/api/news?*", route => route.fulfill({ json: { news } }));
  await page.goto("/news");
  const filter = page.getByRole("button", { name: "Wissen", exact: true });
  await filter.press("Enter");
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("article")).toHaveCount(2);
  await page.getByRole("searchbox").fill("  Sternwarte ");
  await expect(page.locator("article")).toHaveCount(1);
  await expect(page.locator("article")).toContainText("Sternwarte");
});

test("full playback controls fit a narrow screen with a long title", async ({ page }) => {
  await establishSession(page, code!, "Player layout");
  const entity_id = "media_player.kuche";
  const players = [{ id: "speaker", nickname: "Küche", driver: "home_assistant", config: { entity_id }, position: 0 }];
  const fetchedAt = new Date().toISOString();
  const entities = [{
    entity_id, domain: "media_player", name: "Küche", state: "playing", last_changed: fetchedAt,
    attributes: {
      media_title: "Frühstücksradio mit Musik und Geschichten aus der Region",
      volume_level: 0.45, supported_features: 1048575, source_list: ["Radio", "Film und Fernsehen"], source: "Radio",
    },
  }];
  await page.route("**/api/media-players?*", route => route.fulfill({ json: { players } }));
  await page.route("**/api/homeassistant/family-states?*", route =>
    route.fulfill({ json: { entities, fetchedAt } }));
  await page.goto("/media");
  await expect(page.getByText(entities[0].attributes.media_title)).toBeVisible();
  const controls = page.locator('main button[aria-label], main button:has-text("Durchsuchen"), main select');
  await expect.poll(() => controls.count()).toBeGreaterThanOrEqual(7);
  for (const control of await controls.all()) {
    await expect(control).toBeVisible();
    const rect = await control.evaluate(el => el.getBoundingClientRect().toJSON());
    expect(rect.left).toBeGreaterThanOrEqual(0);
    expect(rect.right).toBeLessThanOrEqual(320);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
