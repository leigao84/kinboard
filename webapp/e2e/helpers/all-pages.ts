import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Opens "All pages" from the navigation bar and returns the entry for `href`
 * in it: whether a page is in this device's navigation at all. The bar itself
 * shows favourites only. The overview follows changes while it is open; a
 * reload or a tap on an entry closes it.
 */
export async function inAllPages(page: Page, href: string): Promise<Locator> {
  const overview = page.getByTestId("page-overview");
  if (!(await overview.isVisible())) {
    await page.getByTestId("all-pages").filter({ visible: true }).click({ timeout: 60_000 });
    await expect(overview.locator('a[href="/todos"]')).toBeVisible({ timeout: 30_000 });
  }
  return overview.locator(`a[href="${href}"]`);
}
