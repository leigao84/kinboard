import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { establishSession } from "../session";
import { dbContainer } from "../whole-database";
import { createOwnFamily, type OwnFamily } from "./own-family";

/**
 * axe-core on a page of the running app, for a11y-pages.spec.ts and
 * a11y-more-pages.spec.ts: what is checked and how a page is brought to rest
 * first. Why it is done this way is in a11y-pages.spec.ts.
 */
const AXE = readFileSync(createRequire(__filename).resolve("axe-core/axe.min.js"), "utf8");
const RULES = [
  "document-title", "html-has-lang", "button-name", "link-name", "input-button-name", "image-alt", "label", "select-name",
  "aria-command-name", "aria-input-field-name", "aria-toggle-field-name", "aria-dialog-name", "color-contrast",
];

/** A family with one or two of everything the pages list, and no festival. */
export function a11yFamily(prefix: string): OwnFamily {
  const family = createOwnFamily(prefix);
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
  return family;
}

/** Drawn, loaded and still: nothing busy, no skeleton (the settings' online dot pulses for good), no transition running. */
export async function settled(page: Page) {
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

export async function violations(page: Page): Promise<string[]> {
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

/**
 * The page in one theme, at rest. It is there when `shows`, something of the
 * family's own, is; without it, when it has a heading.
 */
export async function openForAxe(page: Page, family: OwnFamily, route: string, theme: "light" | "dark", shows?: string) {
  test.setTimeout(120_000);
  await page.addInitScript((t) => {
    localStorage.setItem("theme", t);
    localStorage.setItem("tiedenwerk_motion", "off");
  }, theme);
  // The forecast comes from outside and says something else every hour.
  await page.route("**/api/weather**", (request) => request.fulfill({ status: 503, json: { error: "stubbed" } }));
  await establishSession(page, family.joinCode, "claude-a11y-pages");
  await page.goto(route, { waitUntil: "domcontentloaded" });
  const main = page.locator("main");
  await expect((shows ? main.getByText(shows) : main.getByRole("heading")).filter({ visible: true }).first()).toBeVisible({ timeout: 90_000 });
  await expect(page.locator("html")).toHaveClass(new RegExp(`(^|\\s)${theme}(\\s|$)`));
  await settled(page);
}
