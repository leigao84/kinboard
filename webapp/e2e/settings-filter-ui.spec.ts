import { expect, test } from "@playwright/test";
import { establishSession } from "./session";

const code = process.env.FAMILY_CODE;
test.skip(!code, "Needs a family session");
test.use({ serviceWorkers: "block", locale: "de-DE", viewport: { width: 320, height: 844 } });

for (const [route, term, label] of [
  ["plugins", "ENERGIE", "Energie"],
  ["hints", "AUTO ANSTECKEN", "Auto anstecken"],
]) {
  test(`${route} filters the list without changing any switch`, async ({ page }) => {
    await establishSession(page, code!, `filter-${route}`);
    await page.context().addCookies([{ name: "NEXT_LOCALE", value: "de", url: new URL(page.url()).origin }]);
    await page.goto(`/settings/${route}`);
    const search = page.getByRole("searchbox");
    const switches = page.locator("main").getByRole("switch");
    const target = page.getByRole("switch", { name: label, exact: true });
    await expect(target).toBeVisible();
    const count = await switches.count();
    expect(count).toBeGreaterThan(1);
    const checked = await target.getAttribute("aria-checked");
    await search.fill(`  ${term}  `);
    await expect(target).toBeVisible();
    expect(await switches.count()).toBeLessThan(count);
    if (route === "hints") {
      await search.fill("niedrigem Akkustand");
      await expect(target).toBeVisible();
      await expect(page.locator('select[name="plug-in-reminder.afterHour"]')).toBeEnabled();
    }
    await search.fill("xxx-no-matching-setting-xxx");
    await expect(switches).toHaveCount(0);
    await expect(page.getByText("Keine passenden Einträge")).toBeVisible();
    await page.getByRole("button", { name: "Suche leeren" }).click();
    await expect(search).toBeFocused();
    await expect(switches).toHaveCount(count);
    await expect(target).toHaveAttribute("aria-checked", checked!);
    await search.fill(term);
    await search.press("Escape");
    await expect(search).toHaveValue("");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });
}
