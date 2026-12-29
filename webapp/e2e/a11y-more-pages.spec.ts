import { test, expect } from "@playwright/test";
import { a11yFamily, familyTime, openForAxe, settled, violations } from "./helpers/a11y";
import { inAllPages } from "./helpers/all-pages";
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

/** Pages of the family's own things: checked once they show them. */
const WITH_CONTENT: Record<string, string> = {
  "/meals": "Tomato soup", "/notes": "Return the library books", "/schedule": "Maths", "/pocket-money": "Skateboard",
  "/stonks": "Acme", "/vehicles": "Blitz", "/cameras": "Front door",
};
const ROUTES = [
  ...Object.keys(WITH_CONTENT), "/recipes/new", "/recipes/search", "/energy", "/home-automation", "/media", "/photos", "/news",
  "/settings/people", "/settings/devices", "/settings/theme", "/settings/language", "/settings/navigation", "/settings/widgets",
  "/settings/integrations", "/settings/calendar", "/settings/caldav", "/settings/ics", "/settings/weather", "/settings/google",
  "/settings/homeassistant", "/settings/vehicles", "/settings/media-players", "/settings/photos", "/settings/news",
  "/settings/pocket-money", "/settings/stonks", "/settings/cameras", "/settings/notifications", "/settings/schedule",
  "/settings/bring", "/settings/catalogue", "/settings/plugins", "/settings/recycle-bin", "/settings/hints",
];

for (const theme of ["light", "dark"] as const) {
  for (const route of ROUTES) {
    test(`${route} in ${theme}: names, labels, title and contrast`, async ({ page }) => {
      await openForAxe(page, family, route, theme, WITH_CONTENT[route]);
      expect(await violations(page)).toEqual([]);
    });
  }

  // The timetable looks different before, in, between and after the lessons
  // (08:00 to 08:45, 08:50 to 09:35): at the runner's own hour each of the
  // three faults it had was seen by some runs and not by others.
  for (const [when, minutes] of [["before", 7 * 60], ["in the first lesson of", 8 * 60 + 20], ["in the last lesson of", 9 * 60 + 10], ["after", 11 * 60]] as const) {
    for (const [route, shows] of [["/", undefined], ["/schedule", "Maths"]] as const) {
      test(`${route} in ${theme}, ${when} a school day: contrast`, async ({ page }) => {
        await openForAxe(page, family, route, theme, shows, familyTime(family, minutes));
        expect(await violations(page)).toEqual([]);
      });
    }
  }

  for (const [size, viewport] of [["phone", { width: 390, height: 844 }], ["wall", { width: 1080, height: 1920 }]] as const) {
    test(`"All pages" on a ${size} in ${theme}: open, and while choosing favourites`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openForAxe(page, family, "/todos", theme, "Water the plants");
      await inAllPages(page, "/todos");
      const overview = page.getByTestId("page-overview");
      await settled(page);
      expect(await violations(page)).toEqual([]);
      await overview.getByRole("button", { name: /favourites/i }).click();
      await expect(overview.getByRole("button", { pressed: true }).first()).toBeVisible();
      await settled(page);
      expect(await violations(page)).toEqual([]);
    });
  }
}
