import { test, expect } from "@playwright/test";
import { a11yFamily, openForAxe, settled, violations } from "./helpers/a11y";
import { deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";

/**
 * axe-core on the pages a household uses most, as they are drawn, in light
 * and in dark: every control and field has a name, the page has a title, and
 * text clears its contrast. The source guards (icon-button-labels,
 * field-labels, status-text-contrast) read every file but only what is
 * written there; this reads what came out.
 *
 * Kept steady on purpose: a family of its own with fixed content, so neither
 * the demo's data nor another spec decides the result; no festival, whose
 * colours come and go with the date; animations off, because text halfway
 * through a fade has no contrast to speak of. Only rules that say yes or no
 * run: what axe cannot decide (text over a picture) it reports apart, and
 * that fails nothing.
 */
const FAMILY_CODE = process.env.FAMILY_CODE ?? "";
test.skip(!FAMILY_CODE, "needs FAMILY_CODE and a running stack");
// The service worker would answer some requests from its cache.
test.use({ serviceWorkers: "block", locale: "en-US" });
// One worker for the file: they share the family beforeAll makes.
test.describe.configure({ mode: "default" });

const PREFIX = "e2e-a11y-pages-";
let family: OwnFamily;
test.beforeAll(() => {
  family = a11yFamily(PREFIX);
});
test.afterAll(() => {
  if (family) deleteOwnFamilies(PREFIX);
});

/** The page is there when what it shows of the family's own is. */
const PAGES: { route: string; shows: string }[] = [
  { route: "/", shows: "Swimming" },
  { route: "/calendar", shows: "Swimming" },
  { route: "/todos", shows: "Water the plants" },
  { route: "/shopping", shows: "Milk" },
  { route: "/birthdays", shows: "Grandma" },
  { route: "/recipes", shows: "Lasagne" },
  { route: "/settings", shows: "Settings" },
  { route: "/settings/screensaver", shows: "Screensaver" },
  { route: "/settings/homeassistant/rooms", shows: "Manage rooms" },
];

for (const theme of ["light", "dark"] as const) {
  for (const { route, shows } of PAGES) {
    test(`${route} in ${theme}: names, labels, title and contrast`, async ({ page }) => {
      await openForAxe(page, family, route, theme, shows);
      expect(await violations(page)).toEqual([]);
    });
  }

  test(`the new-event dialog in ${theme}: every field says what it is`, async ({ page }) => {
    await openForAxe(page, family, "/calendar", theme, "Swimming");
    await page.getByRole("button", { name: "New event" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("combobox", { name: "Person" })).toBeVisible();
    await expect(dialog.getByRole("combobox", { name: "Calendar" })).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });

  test(`the new-task sheet in ${theme}: every field says what it is`, async ({ page }) => {
    await openForAxe(page, family, "/todos", theme, "Water the plants");
    await page.getByRole("button", { name: "New task" }).filter({ visible: true }).first().click();
    const sheet = page.getByTestId("todo-sheet");
    await expect(sheet.getByRole("textbox", { name: "Title" })).toBeVisible();
    await expect(sheet.getByRole("combobox", { name: "Assign to" })).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });
}
