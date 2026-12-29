import { expect, test } from "@playwright/test";
import { establishSession } from "./session";
import { routeSetting } from "./helpers/route-setting";

const code = process.env.FAMILY_CODE;
test.skip(!code, "Needs a family session");
test.use({ serviceWorkers: "block", locale: "de-DE", viewport: { width: 320, height: 844 } });

test("saving reopens an invalid video service without losing other drafts", async ({ page }) => {
  await establishSession(page, code!, "video-settings");
  await routeSetting(page, "videos_services", () => "missing");
  const writes: unknown[] = [];
  await page.route("**/api/settings", route => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });

  await page.goto("/settings/videos");
  const rows = page.locator("#services details");
  const first = rows.first();
  const second = rows.nth(1);
  await first.locator("summary").click();
  const name = first.locator('input[id$="-name"]');
  const draft = "FamilienmediathekMitEinemSehrLangenNamen";
  await name.fill(draft);
  await first.locator("summary").click();
  await second.locator("summary").click();
  const url = second.locator('input[id$="-url"]');
  await url.fill("invalid");
  await second.locator("summary").click();
  await page.locator("main").getByRole("button").last().click();

  await expect(url).toBeFocused();
  await expect(url).toHaveValue("invalid");
  await expect(name).toHaveValue(draft);
  await expect(name).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  expect(writes).toEqual([]);
});
