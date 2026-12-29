import { test, expect } from "@playwright/test";
import { establishSession } from "./session";

/**
 * Settings → Navigation → Icons only (#282): in the bar of a large screen the
 * pages are larger icons without names, as many as fit in one row, while Home
 * and "All pages" keep their names. Each icon keeps its name for assistive
 * tech and as a tooltip, and the switch is per device. Needs the stack
 * (FAMILY_CODE) and a dev server.
 */

const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");

test("icons only fits more pages in one row and keeps every entry named", async ({ page }) => {
  // A portrait wall screen at 100%: the bar is the wall bar, not the phone's.
  await page.setViewportSize({ width: 1080, height: 1920 });
  await establishSession(page, familyCode!, "nav-icons-only");
  await page.goto("/settings/navigation");

  const row = page.locator("nav.signature-dock [data-nav-row]");
  const calendar = row.locator('a[href="/calendar"]');
  await expect(calendar).toContainText(/Kalender|Calendar|Calendrier/);
  const before = await row.locator("a").count();

  const toggle = page.getByRole("switch", { name: /Nur Symbole|Icons only|Icônes seules/ });
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem("tiedenwerk.nav-icons-only"))).toBe("true");

  await expect(row).toHaveAttribute("data-icons-only", "");
  await expect(calendar).not.toContainText(/Kalender|Calendar|Calendrier/);
  await expect(calendar).toHaveAccessibleName(/Kalender|Calendar|Calendrier/);
  await expect(row.locator('a[href="/"]')).toContainText(/Home|Accueil/);
  await expect(row.getByTestId("all-pages")).toContainText(/Alle Seiten|All pages|Toutes les pages/);
  // Larger icons, at least the 44px touch target, more of them, in one row that fits.
  expect((await calendar.locator("svg").first().boundingBox())!.width).toBeGreaterThanOrEqual(24);
  expect((await calendar.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  await expect.poll(() => row.locator("a").count()).toBeGreaterThan(before);
  await expect.poll(() => row.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

  // Off again: names come back.
  await toggle.click();
  await expect(calendar).toContainText(/Kalender|Calendar|Calendrier/);
});
