import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * The day card on the built-in Home in a browser: as tall at every hour,
 * while loading, after a failure and on an empty day, so that nothing under
 * it moves; every target 48px; a tapped tab that goes back to the present;
 * and today's strip in its place when it is switched off. Needs the stack
 * (FAMILY_CODE), in a family of its own.
 */
test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE and a running stack");
test.use({ serviceWorkers: "block", timezoneId: "Europe/Berlin", reducedMotion: "reduce" } as never);

const PREFIX = "e2e-day-card-";
/** A Monday with school. */
const DAY = "2027-01-11";
let family: OwnFamily;

function sql(input: string) {
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q"], { input });
}
const setting = (key: string, value: unknown) =>
  sql(`INSERT INTO settings (family_id, key, value) VALUES ('${family.id}', '${key}', '${JSON.stringify(value)}') ON CONFLICT (family_id, key) DO UPDATE SET value = EXCLUDED.value;`);

test.beforeAll(() => {
  family = createOwnFamily(PREFIX);
  const id = family.id;
  sql(`
    INSERT INTO settings (family_id, key, value) VALUES
      ('${id}', 'festivals', '{"enabled": false, "chosen": null}'), ('${id}', 'screensaver', '{"screensaverTimeout": 0}'), ('${id}', 'timezone', '"Europe/Berlin"')
      ON CONFLICT (family_id, key) DO UPDATE SET value = EXCLUDED.value;
    INSERT INTO people (family_id, name, color, is_child) VALUES ('${id}', 'Mia', '#8a5bb0', true), ('${id}', 'Ben', '#2f8f5b', true);
    INSERT INTO schedules (family_id, person_id, day_of_week, time_slots)
      SELECT '${id}', p.id, d, jsonb_build_array(jsonb_build_object('period', 1, 'start', CASE p.name WHEN 'Mia' THEN '08:00' ELSE '08:50' END, 'end', '10:00', 'subject', 'Sport, Schwimmen und Kunst'))
      FROM people p, generate_series(1, 5) d WHERE p.family_id = '${id}';
    INSERT INTO todos (family_id, title, due_date) VALUES ('${id}', 'Water the plants', '${DAY}');
    WITH c AS (INSERT INTO calendars (family_id, name, color) VALUES ('${id}', 'Family', '#3b82f6') RETURNING id)
    INSERT INTO events (calendar_id, title, start_at, end_at)
      SELECT c.id, t, s::timestamptz, s::timestamptz + interval '1 hour' FROM c, (VALUES
        ('Dentist', '${DAY} 08:30 Europe/Berlin'), ('Piano lesson with a very long name that has to be cut', '${DAY} 15:30 Europe/Berlin'),
        ('Football', '${DAY} 17:15 Europe/Berlin'), ('Choir', '${DAY} 19:30 Europe/Berlin'), ('Car to the garage', '2027-01-12 07:45 Europe/Berlin')) x(t, s);`);
});
test.afterAll(() => {
  if (family) deleteOwnFamilies(PREFIX);
});

/** Home at `time` of DAY on the device's clock, with its session said to last beyond it. */
async function home(page: Page, time: string, before?: () => Promise<unknown>) {
  await establishSession(page, family.joinCode, "claude-day-card");
  await page.goto("about:blank");
  const at = new Date(`${DAY}T${time}:00+01:00`);
  await page.route(/\/api\/session\/(token|resume)/, async (route) => {
    const response = await route.fetch();
    const body = await response.json().catch(() => null);
    if (!body?.expiresAt) return route.fulfill({ response });
    return route.fulfill({ response, json: { ...body, expiresAt: Math.floor(at.getTime() / 1000) + 36_000 } });
  });
  await before?.();
  await page.clock.install({ time: at });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("day-card")).toBeVisible({ timeout: 120_000 });
}
const body = (page: Page) => page.getByTestId("day-card-body");
const ready = (page: Page) => expect(body(page)).not.toHaveAttribute("aria-busy", "true", { timeout: 60_000 });
const height = async (page: Page) => Math.round((await page.getByTestId("day-card").boundingBox())!.height * 10) / 10;

for (const [name, width, size] of [["phone", 390, 844], ["portrait wall", 1080, 1920], ["landscape wall", 1920, 1080]] as const) {
  test(`${name}: one height at every hour and on every tab, nothing cut out of the card, 48px targets`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height: size });
    const heights: Record<string, number> = {};
    for (const time of ["07:05", "14:40", "18:40", "21:45"]) {
      await home(page, time);
      await ready(page);
      for (const tab of ["Morning", "Afternoon", "Evening"]) {
        await page.getByTestId("day-card").getByText(tab, { exact: true }).click();
        heights[`${time} ${tab}`] = await height(page);
        const odd = await page.getByTestId("day-card").evaluate((card) => {
          const box = card.getBoundingClientRect();
          const found: string[] = [];
          for (const el of card.querySelectorAll<HTMLElement>("a, button")) {
            const r = el.getBoundingClientRect();
            const what = (el.textContent ?? "").slice(0, 30);
            if (r.height < 47.5 || r.width < 47.5) found.push(`${what}: ${r.width}x${r.height}`);
            if (r.left < box.left || r.right > box.right + 0.5 || r.bottom > box.bottom + 0.5) found.push(`${what}: outside the card`);
          }
          return found;
        });
        expect(odd, `${time} ${tab}`).toEqual([]);
      }
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }
    expect(new Set(Object.values(heights)).size, JSON.stringify(heights)).toBe(1);
  });
}

test("as tall while loading, when the appointments fail and on an empty day; a failure never reads as one", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1080, height: 1920 });
  await home(page, "14:40");
  await ready(page);
  const full = await height(page);
  await page.unrouteAll({ behavior: "ignoreErrors" });

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await home(page, "14:40", () => page.route("**/rest/v1/events?**", async (route) => {
    await held;
    await route.fulfill({ json: [] });
  }));
  await expect(body(page)).toHaveAttribute("aria-busy", "true");
  await expect(body(page)).toHaveText("");
  expect(await height(page)).toBe(full);
  release();
  await ready(page);
  await expect(body(page)).toContainText("No appointments");
  expect(await height(page)).toBe(full);
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // Only a whole-day appointment: it is the large item, however long its name.
  const wedding = {
    id: "00000000-0000-4000-8000-00000000da11", title: "Wedding of Aunt Margarethe and Uncle Friedrich in Oldenburg", all_day: true,
    starts_on: DAY, ends_on: DAY, start_at: `${DAY}T00:00:00Z`, end_at: `${DAY}T23:00:00Z`, calendar: null, calendar_id: null, person_id: null,
  };
  await home(page, "18:40", () => page.route("**/rest/v1/events?**", (route) => route.fulfill({ json: [wedding] })));
  await ready(page);
  await expect(body(page)).toContainText("Wedding of Aunt Margarethe");
  await expect(body(page)).not.toContainText("No appointments");
  expect(await height(page)).toBe(full);
  await page.unrouteAll({ behavior: "ignoreErrors" });

  await home(page, "14:40", () => page.route("**/rest/v1/events?**", (route) => route.fulfill({ status: 400, json: { message: "down" } })));
  // The client asks a few times before it gives up.
  await expect(body(page)).toContainText("Not loaded: events", { timeout: 60_000 });
  await expect(body(page)).not.toContainText("No appointments");
  expect(await height(page)).toBe(full);
});

test("a tapped tab goes back to the present a minute after the last touch", async ({ page }) => {
  test.setTimeout(180_000);
  await home(page, "07:05");
  await ready(page);
  const card = page.getByTestId("day-card");
  const title = card.getByRole("heading");
  await expect(title).toHaveText("Before you set off");
  await card.getByText("Afternoon", { exact: true }).click();
  await expect(title).toHaveText("Still to come today");
  await page.clock.fastForward(40_000);
  await title.click();
  await page.clock.fastForward(40_000);
  await expect(title).toHaveText("Still to come today");
  await page.clock.fastForward(25_000);
  await expect(title).toHaveText("Before you set off");
});

test("switched off, today's strip is back in the clock block", async ({ page }) => {
  test.setTimeout(180_000);
  await home(page, "07:05");
  await expect(page.getByTestId("today-strip")).toHaveCount(0);
  setting("day_card", { show: false });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("today-strip")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("day-card")).toHaveCount(0);
});
