import { test, expect } from "@playwright/test";
import { a11yFamily, openForAxe, violations } from "./helpers/a11y";
import { deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";

/**
 * The check of a11y-pages.spec.ts on the other pages visual-audit.spec.ts
 * goes to, in light and in dark. Apart from that one, which is the pages a
 * household uses most and says what each has to show.
 */
const FAMILY_CODE = process.env.FAMILY_CODE ?? "";
test.skip(!FAMILY_CODE, "needs FAMILY_CODE and a running stack");
test.use({ serviceWorkers: "block", locale: "en-US" });
// One worker for the file: they share the family beforeAll makes.
test.describe.configure({ mode: "default" });

const PREFIX = "e2e-a11y-more-pages-";
let family: OwnFamily;
test.beforeAll(() => {
  family = a11yFamily(PREFIX);
});
test.afterAll(() => {
  if (family) deleteOwnFamilies(PREFIX);
});

const ROUTES = [
  "/meals", "/recipes/new", "/recipes/search", "/energy", "/home-automation", "/cameras", "/schedule", "/media", "/photos",
  "/news", "/notes", "/pocket-money", "/stonks", "/vehicles",
  "/settings/people", "/settings/devices", "/settings/theme", "/settings/language", "/settings/navigation", "/settings/widgets",
  "/settings/integrations", "/settings/calendar", "/settings/caldav", "/settings/ics", "/settings/weather", "/settings/google",
  "/settings/homeassistant", "/settings/vehicles", "/settings/media-players", "/settings/photos", "/settings/news",
  "/settings/pocket-money", "/settings/stonks", "/settings/cameras", "/settings/notifications", "/settings/schedule",
  "/settings/bring", "/settings/catalogue", "/settings/plugins", "/settings/recycle-bin", "/settings/hints",
];

for (const theme of ["light", "dark"] as const) {
  for (const route of ROUTES) {
    test(`${route} in ${theme}: names, labels, title and contrast`, async ({ page }) => {
      await openForAxe(page, family, route, theme);
      expect(await violations(page)).toEqual([]);
    });
  }
}
