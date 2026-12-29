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
      INSERT INTO people (family_id, name, color, is_child) VALUES (${id}, 'Alex', '#4A8FD6', false), (${id}, 'Mia', '#D98A2B', true);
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
      WITH plan AS (INSERT INTO meal_plans (family_id, week_start) VALUES (${id}, date_trunc('week', ${today})::date) RETURNING id)
        INSERT INTO meal_plan_entries (meal_plan_id, date, meal_type, note, recipe_id)
        SELECT id, ${today}, 'lunch', 'Tomato soup', NULL FROM plan
        UNION ALL SELECT plan.id, ${today}, 'dinner', NULL, recipes.id FROM plan, recipes WHERE family_id = ${id} AND title = 'Pancakes';
      INSERT INTO notes (family_id, content, pinned, person_id) VALUES
        (${id}, 'Wifi code is on the fridge', true, NULL),
        (${id}, 'Return the library books', false, (SELECT id FROM people WHERE family_id = ${id} AND name = 'Mia'));
      INSERT INTO subjects (family_id, name, color) VALUES (${id}, 'Maths', '#4A8FD6'), (${id}, 'Music', '#F2C94C');
      INSERT INTO schedules (family_id, person_id, day_of_week, time_slots)
        SELECT ${id}, p.id, day, '[{"period":1,"start":"08:00","end":"08:45","subject":"Maths","room":"12"},{"period":2,"start":"08:50","end":"09:35","subject":"Music"}]'
        FROM people p, generate_series(0, 6) day WHERE p.family_id = ${id} AND p.name = 'Mia';
      WITH account AS (
        INSERT INTO pocket_money_accounts (family_id, person_id, currency, balance_cents, apr_bps, weekly_allowance_cents, allowance_day_of_week, lifetime_saved_cents)
        SELECT ${id}, id, 'EUR', 2480, 300, 500, 6, 7300 FROM people WHERE family_id = ${id} AND name = 'Mia' RETURNING id
      ), booked AS (
        INSERT INTO pocket_money_transactions (account_id, amount_cents, type, note) SELECT id, 500, 'manual_deposit', 'From Grandma' FROM account
      ) INSERT INTO pocket_money_goals (account_id, name, target_amount_cents, is_primary) SELECT id, 'Skateboard', 5000, true FROM account;
      INSERT INTO tickers (family_id, position, symbol, asset_type, nickname) VALUES (${id}, 0, 'ACME', 'stock', 'Acme'), (${id}, 1, 'DOWN', 'stock', NULL);
      INSERT INTO vehicles (family_id, position, vendor, nickname, config) VALUES
        (${id}, 0, 'generic-ev', 'Blitz', '{"battery_level":"sensor.blitz_battery","battery_range":"sensor.blitz_range","locked":"binary_sensor.blitz_lock"}'),
        (${id}, 1, 'generic-ev', 'Zoe', '{"battery_level":"sensor.zoe_battery"}');
      INSERT INTO settings (family_id, key, value) VALUES
        (${id}, 'cameras', '{"cameras":[
          {"id":"door","name":"Front door","stream_type":"mjpeg","stream_url":"http://camera.invalid/door","enabled":true,"position":0,"created_at":"2026-01-01T00:00:00Z"},
          {"id":"garden","name":"Garden","stream_type":"mjpeg","stream_url":"http://camera.invalid/garden","enabled":true,"position":1,"created_at":"2026-01-01T00:00:00Z"}]}');
    `,
  });
  return family;
}

/** A time on the family's today, in minutes after its midnight. */
export function familyTime(family: OwnFamily, minutes: number): Date {
  const out = execFileSync("docker", ["exec", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-c",
    `SELECT extract(epoch FROM (public.family_today('${family.id}') + interval '${minutes} minutes') AT TIME ZONE public.family_time_zone('${family.id}'))`], { encoding: "utf8" });
  return new Date(Number(out.trim()) * 1000);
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

/** What the family's cars, cameras and stocks say, from no Home Assistant, camera or market. */
async function stubDevicesAndMarkets(page: Page) {
  const state = (id: string, value: string, attributes: Record<string, unknown>) =>
    ({ entity_id: id, domain: id.split(".")[0], name: id, state: value, attributes, last_changed: "2026-01-01T00:00:00Z" });
  const charge = { unit_of_measurement: "%", device_class: "battery" };
  const entities = [
    state("sensor.blitz_battery", "64", charge),
    state("sensor.blitz_range", "312", { unit_of_measurement: "km" }),
    state("binary_sensor.blitz_lock", "off", { device_class: "lock" }),
    state("sensor.zoe_battery", "12", charge),
  ];
  await page.route(/\/api\/settings\?.*key=home_assistant(&|$)/, (route) =>
    route.fulfill({ json: { value: { url: "http://home-assistant.invalid:8123", access_token: "e2e-not-a-token", dashboards: [] } } }));
  await page.route(/\/api\/homeassistant\/family-states/, (route) => route.fulfill({ json: { entities, fetchedAt: new Date().toISOString() } }));
  await page.route(/\/api\/homeassistant\/history/, (route) => route.fulfill({ json: { histories: [] } }));
  const quote = (symbol: string, price: number, change: number) => ({
    symbol, shortName: symbol, price, change, changePercent: change, currency: "EUR", marketState: "REGULAR", exchange: null, asOf: "2026-01-01T00:00:00Z",
  });
  await page.route(/\/api\/stonks\/quote/, (route) => route.fulfill({ json: { quotes: [quote("ACME", 112.4, 1.8), quote("DOWN", 40.1, -2.6)] } }));
  await page.route(/\/api\/stonks\/chart/, (route) => route.fulfill({ json: { candles: [] } }));
  // One dark pixel: a camera's own picture is not what is checked.
  const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  await page.route(/\/api\/cameras\?/, (route) => route.fulfill({ contentType: "image/png", body: pixel }));
}

/**
 * The page in one theme, at rest. It is there when `shows`, something of the
 * family's own, is; without it, when it has a heading. `at` is the time of
 * day the screen believes it is.
 */
export async function openForAxe(page: Page, family: OwnFamily, route: string, theme: "light" | "dark", shows?: string, at?: Date) {
  if (at) await page.clock.setFixedTime(at);
  test.setTimeout(120_000);
  await page.addInitScript((t) => {
    localStorage.setItem("theme", t);
    localStorage.setItem("tiedenwerk_motion", "off");
  }, theme);
  // The forecast comes from outside and says something else every hour.
  await page.route("**/api/weather**", (request) => request.fulfill({ status: 503, json: { error: "stubbed" } }));
  await stubDevicesAndMarkets(page);
  await establishSession(page, family.joinCode, "claude-a11y-pages");
  await page.goto(route, { waitUntil: "domcontentloaded" });
  const main = page.locator("main");
  await expect((shows ? main.getByText(shows) : main.getByRole("heading")).filter({ visible: true }).first()).toBeVisible({ timeout: 90_000 });
  await expect(page.locator("html")).toHaveClass(new RegExp(`(^|\\s)${theme}(\\s|$)`));
  await settled(page);
}
