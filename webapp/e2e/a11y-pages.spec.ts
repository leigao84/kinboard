import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { test, expect, type Page } from "@playwright/test";
import { establishSession } from "./session";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { dbContainer } from "./whole-database";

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
const AXE = readFileSync(createRequire(__filename).resolve("axe-core/axe.min.js"), "utf8");
const RULES = [
  "document-title", "html-has-lang", "button-name", "link-name", "input-button-name", "image-alt", "label", "select-name",
  "aria-command-name", "aria-input-field-name", "aria-toggle-field-name", "aria-dialog-name", "color-contrast",
];

let family: OwnFamily;
test.beforeAll(() => {
  family = createOwnFamily(PREFIX);
  const id = `'${family.id}'`;
  // The day the pages show: current_date is UTC's, which is yesterday between midnight in Berlin and midnight UTC.
  const today = `public.family_today(${id})`;
  // The event runs all day: Home drops one that is over, and the spec has to pass at any hour.
  const at = (time: string) => `(${today} + time '${time}') AT TIME ZONE public.family_time_zone(${id})`;
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q"], {
    input: `
      INSERT INTO settings (family_id, key, value) VALUES (${id}, 'festivals', '{"enabled": false, "chosen": null}');
      INSERT INTO people (family_id, name, color) VALUES (${id}, 'Alex', '#4A8FD6'), (${id}, 'Mia', '#D98A2B');
      INSERT INTO calendars (family_id, person_id, name, color)
        SELECT ${id}, id, 'Family', '#3FA56B' FROM people WHERE family_id = ${id} AND name = 'Alex';
      INSERT INTO events (calendar_id, title, start_at, end_at)
        SELECT id, 'Swimming', ${at("00:00")}, ${at("23:59")}
        FROM calendars WHERE family_id = ${id};
      INSERT INTO todos (family_id, title, completed, due_date) VALUES
        (${id}, 'Water the plants', false, now()), (${id}, 'Return the books', false, now() - interval '3 days'),
        (${id}, 'Book the dentist', false, now() + interval '5 days'), (${id}, 'Take out the bins', true, now());
      INSERT INTO shopping_items (family_id, name, checked) VALUES (${id}, 'Milk', false), (${id}, 'Bread', true);
      INSERT INTO birthdays (family_id, name, date) VALUES
        (${id}, 'Grandma', (${today} + 3) - interval '70 years'), (${id}, 'Ben', (${today} + 90) - interval '9 years');
      INSERT INTO recipes (family_id, title, difficulty, total_time_minutes) VALUES
        (${id}, 'Pancakes', 'einfach', 20), (${id}, 'Lasagne', 'mittel', 90), (${id}, 'Beef Wellington', 'schwer', 180);
    `,
  });
});
test.afterAll(() => {
  if (family) deleteOwnFamilies(PREFIX);
});

/** Drawn, loaded and still: nothing busy, no skeleton (the settings' online dot pulses for good), no transition running. */
async function settled(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator("main .animate-pulse:not(.bg-success), main[aria-busy=true]")).toHaveCount(0, { timeout: 30_000 });
  // The entrance fades are the library's own, not all of them CSS animations.
  await page.waitForFunction(() =>
    [...document.querySelectorAll<HTMLElement>("main [style*=opacity]")].every((el) => getComputedStyle(el).opacity === "1"),
  );
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().endTime === Infinity),
  );
}

async function violations(page: Page): Promise<string[]> {
  await page.evaluate(AXE);
  return page.evaluate(async (rules) => {
    type Axe = { run: (context: unknown, options: unknown) => Promise<{ violations: { id: string; nodes: { target: unknown[]; html: string; any: { message: string }[] }[] }[] }> };
    const { violations } = await (window as unknown as { axe: Axe }).axe.run(
      // The dev server's own overlay is not the app.
      { exclude: [["nextjs-portal"]] },
      { runOnly: { type: "rule", values: rules }, resultTypes: ["violations"] },
    );
    return violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} | ${n.html.slice(0, 140)} | ${n.any[0]?.message ?? ""}`));
  }, RULES);
}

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
      await open(page, route, shows, theme);
      expect(await violations(page)).toEqual([]);
    });
  }

  test(`the new-event dialog in ${theme}: every field says what it is`, async ({ page }) => {
    await open(page, "/calendar", "Swimming", theme);
    await page.getByRole("button", { name: "New event" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("combobox", { name: "Person" })).toBeVisible();
    await expect(dialog.getByRole("combobox", { name: "Calendar" })).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });
}

async function open(page: Page, route: string, shows: string, theme: "light" | "dark") {
  test.setTimeout(120_000);
  await page.addInitScript((t) => {
    localStorage.setItem("theme", t);
    localStorage.setItem("tiedenwerk_motion", "off");
  }, theme);
  // The forecast comes from outside and says something else every hour.
  await page.route("**/api/weather**", (request) => request.fulfill({ status: 503, json: { error: "stubbed" } }));
  await establishSession(page, family.joinCode, "claude-a11y-pages");
  await page.goto(route, { waitUntil: "domcontentloaded" });
  await expect(page.locator("main").getByText(shows).filter({ visible: true }).first()).toBeVisible({ timeout: 90_000 });
  await expect(page.locator("html")).toHaveClass(new RegExp(`(^|\\s)${theme}(\\s|$)`));
  await settled(page);
}
