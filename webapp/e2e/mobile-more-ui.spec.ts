import { expect, test } from "@playwright/test";
import { establishSession } from "./session";

const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");
test.use({ locale: "de-DE" });

test("More keeps long labels readable and returns focus to the tab on Escape", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await establishSession(page, familyCode!, "mobile-more");
  await page.goto("/settings");
  const trigger = page.locator('nav button[aria-haspopup="dialog"]').filter({ hasText: "Mehr" });
  await trigger.click();
  const sheet = page.getByRole("dialog", { name: "Mehr" });
  const entries = sheet.locator("li a");
  await expect(entries.first()).toBeVisible();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 640 });
    await expect.poll(() => sheet.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect.poll(() => entries.evaluateAll((links) => links.every((link) => {
      const label = link.querySelector("span");
      return label && label.scrollWidth <= label.clientWidth && link.clientHeight >= 44;
    }))).toBe(true);
    await entries.last().scrollIntoViewIfNeeded();
    await expect(entries.last()).toBeInViewport();
  }
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();
});
