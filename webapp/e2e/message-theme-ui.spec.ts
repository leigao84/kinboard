import { expect, test, type Page } from "@playwright/test";
import { establishSession } from "./session";

/**
 * Messages at the edge follow the theme the app shows, also when it changes
 * while one is up, in the app's own font and readable in every colour. They
 * were white boxes in the system font on a dark screen (app-toaster.tsx).
 */
const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");
test.use({ locale: "de-DE", serviceWorkers: "block" });

/** What a message of each kind is drawn with, read off the one on screen. */
const look = (page: Page) =>
  page.locator("[data-sonner-toast]").first().evaluate((toast) => {
    const rgba = (text: string) => (text.match(/[\d.]+/g) ?? []).map(Number);
    const over = ([r, g, b, a = 1]: number[], under: number[]) => [r, g, b].map((c, i) => c * a + under[i] * (1 - a));
    const luminance = (c: number[]) => {
      const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const probe = document.createElement("div");
    probe.className = "bg-card";
    document.body.append(probe);
    const card = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const kinds: Record<string, { card: string; contrast: number; text: string }> = {};
    const was = toast.getAttribute("data-type");
    for (const kind of ["default", "success", "error", "warning", "info"]) {
      toast.setAttribute("data-type", kind);
      const style = getComputedStyle(toast);
      let back = rgba(style.backgroundColor).slice(0, 3);
      const tint = style.backgroundImage.match(/rgba?\([^)]*\)/)?.[0];
      if (tint) back = over(rgba(tint), back);
      const [a, b] = [luminance(over(rgba(style.color), back)), luminance(back)].sort((x, y) => y - x);
      kinds[kind] = { card: style.backgroundColor, contrast: (a + 0.05) / (b + 0.05), text: style.color };
    }
    toast.setAttribute("data-type", was ?? "default");
    return { card, kinds, font: getComputedStyle(toast).fontFamily, appFont: getComputedStyle(document.body).fontFamily, theme: toast.closest("[data-sonner-theme]")?.getAttribute("data-sonner-theme") };
  });

function expectOurs(seen: Awaited<ReturnType<typeof look>>, theme: string) {
  expect(seen.theme).toBe(theme);
  expect(seen.font).toBe(seen.appFont);
  for (const [kind, { card, contrast }] of Object.entries(seen.kinds)) {
    expect(card, `${kind} lies on the theme's card`).toBe(seen.card);
    expect(contrast, `${kind} on ${theme}`).toBeGreaterThanOrEqual(4.5);
  }
  expect(new Set(Object.values(seen.kinds).map(({ text }) => text)).size, "each kind has a colour of its own").toBe(5);
}

for (const [theme, other] of [["dark", "light"], ["light", "dark"]]) {
  test(`a message on the ${theme} theme is the theme's, and changes with it`, async ({ page }) => {
    test.setTimeout(150_000);
    await establishSession(page, familyCode!, `message-theme-${test.info().project.name}`);
    await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
    // The Google settings page raises a real message for ?error=… (the OAuth callback).
    await expect(async () => {
      await page.goto("/settings/google?error=e2e-message-theme", { waitUntil: "domcontentloaded" });
      await expect(page.locator("[data-sonner-toast]").first()).toBeVisible({ timeout: 30_000 });
    }).toPass({ timeout: 100_000 });
    // Under the pointer it stays up.
    await page.locator("[data-sonner-toast]").first().hover();
    expectOurs(await look(page), theme);
    await page.evaluate((next) => {
      localStorage.setItem("theme", next);
      window.dispatchEvent(new StorageEvent("storage", { key: "theme", newValue: next }));
    }, other);
    await expect(page.locator(`[data-sonner-theme=${other}] [data-sonner-toast]`).first()).toBeVisible();
    await page.waitForTimeout(500); // sonner's own colour transition
    expectOurs(await look(page), other);
  });
}
