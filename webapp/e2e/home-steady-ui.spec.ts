import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * Nothing on the built-in Home moves once it can be seen. The cards load one
 * by one, and the grid stands at the bottom of the column, so every card that
 * filled in pushed the others up under somebody's finger: a layout shift of
 * 0.58 on the wall screen, where 0.1 is good.
 *
 * Every answer from the server is held back by its own delay here, so the
 * cards fill in at different moments on a fast machine too. Two measures,
 * because WebKit has no layout-shift entries: Chromium's own score, and, in
 * both, how far any visible card or part of the clock block travelled in its
 * layout (offsets, so the entrance animation doesn't count).
 *
 * Needs FAMILY_CODE (a running stack). STEADY_SHOTS=<dir> keeps screenshots.
 */
test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE and a running stack");
test.use({ serviceWorkers: "block", locale: "en-US" });

const PREFIX = "e2e-home-steady-";
const SHOTS = process.env.STEADY_SHOTS;
let family: OwnFamily;
let warm = false;

test.beforeAll(() => {
  family = createOwnFamily(PREFIX);
  const id = family.id;
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q"], {
    input: `
      INSERT INTO settings (family_id, key, value) VALUES
        ('${id}', 'festivals', '{"enabled": false, "chosen": null}'), ('${id}', 'screensaver', '{"screensaverTimeout": 0}');
      INSERT INTO people (family_id, name, color, is_child) VALUES ('${id}', 'Anna', '#e57373', false), ('${id}', 'Henrik', '#64b5f6', true), ('${id}', 'Enno', '#81c784', true);
      INSERT INTO schedules (family_id, person_id, day_of_week, time_slots)
        SELECT '${id}', p.id, d, '[{"period":1,"start":"08:00","end":"08:45","subject":"Maths"},{"period":2,"start":"08:50","end":"09:35","subject":"German"}]'
        FROM people p, generate_series(0, 6) d WHERE p.family_id = '${id}' AND p.is_child;
      INSERT INTO todos (family_id, title, due_date) SELECT '${id}', t, public.family_today('${id}') FROM unnest(ARRAY['Water the plants', 'Feed the cat', 'Tidy the hallway', 'Pack the sports bag']) t;
      INSERT INTO shopping_items (family_id, name) SELECT '${id}', t FROM unnest(ARRAY['Milk', 'Bread', 'Butter', 'Apples', 'Pasta']) t;
      INSERT INTO notes (family_id, content) SELECT '${id}', t FROM unnest(ARRAY['The plumber comes on Thursday', 'Return the library books']) t;
      INSERT INTO birthdays (family_id, name, date) SELECT '${id}', t, (public.family_today('${id}') + (n * 9)::int - interval '40 years')::date
        FROM unnest(ARRAY['Grandma Ilse', 'Uncle Jan', 'Mia']) WITH ORDINALITY x(t, n);
      WITH c AS (INSERT INTO calendars (family_id, name, color) VALUES ('${id}', 'Family', '#3b82f6') RETURNING id)
      INSERT INTO events (calendar_id, title, start_at, end_at, all_day)
        SELECT c.id, t, (d::timestamp AT TIME ZONE 'Europe/Berlin'), ((d + 1)::timestamp AT TIME ZONE 'Europe/Berlin'), true
        FROM c, unnest(ARRAY['Parents evening', 'Swimming course', 'Museum']) WITH ORDINALITY x(t, n), LATERAL (SELECT public.family_today('${id}') + (n - 1)::int AS d) s;`,
  });
});
test.afterAll(() => {
  if (family) deleteOwnFamilies(PREFIX);
});

interface Moves {
  /** Chromium's layout-shift score, without input. */
  score: number;
  /** The furthest any visible piece travelled, in px, and which. */
  far: number;
  what: string;
  /** Cards seen. */
  cards: number;
  shownAt: number;
  /** How long the cards were kept out of sight; about 4000 is Home's limit, i.e. a source that slow. */
  held: number;
  log: string[];
}

async function watch(page: Page) {
  await page.addInitScript(() => {
    const m = { score: 0, far: 0, what: "", cards: 0, shownAt: 0, held: 0, log: [] as string[] };
    (window as unknown as { __moves: typeof m }).__moves = m;
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as unknown as Array<{ value: number; hadRecentInput: boolean; startTime: number; sources: { node?: Element }[] }>) {
          if (e.hadRecentInput) continue;
          m.score += e.value;
          m.log.push(`${Math.round(e.startTime)}ms shift ${e.value.toFixed(3)} ${e.sources.map((s) => (s.node as HTMLElement)?.className?.toString().slice(0, 30)).join(",")}`);
        }
      }).observe({ type: "layout-shift", buffered: true });
    } catch {
      // WebKit: no such entries, the travel below says it.
    }
    const last = new Map<Element, number>();
    const topOf = (el: HTMLElement) => {
      let y = 0;
      for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) y += e.offsetTop;
      return y;
    };
    let mounted = 0;
    const frame = () => {
      if (!mounted && document.querySelector(".home-column")) mounted = performance.now();
      const pieces = document.querySelectorAll<HTMLElement>(".festival-grid > :not(button), .hero-block > *");
      let cards = 0;
      for (const el of pieces) {
        if (el.offsetHeight === 0 || getComputedStyle(el).visibility !== "visible" || getComputedStyle(el).position === "fixed") {
          last.delete(el);
          continue;
        }
        if (el.parentElement!.classList.contains("festival-grid")) cards++;
        const y = topOf(el);
        const was = last.get(el);
        last.set(el, y);
        if (was === undefined) continue;
        const by = Math.abs(y - was);
        if (by > 1) m.log.push(`${Math.round(performance.now())}ms ${by}px ${(el.textContent ?? "").trim().slice(0, 24)}`);
        if (by > m.far) {
          m.far = by;
          m.what = (el.textContent ?? "").trim().slice(0, 40);
        }
      }
      if (cards > 0 && !m.shownAt) {
        m.shownAt = Math.round(performance.now());
        m.held = Math.round(performance.now() - mounted);
      }
      m.cards = Math.max(m.cards, cards);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

for (const [name, width, height] of [["wall", 1080, 1920], ["wall-landscape", 1920, 1080], ["desktop", 1440, 900], ["tablet", 1180, 820], ["phone", 390, 844]] as const) {
  test(`${name}: nothing moves once it can be seen`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height });
    await watch(page);
    await establishSession(page, family.joinCode, "claude-home-steady");
    let held = 0;
    await page.route(/\/(rest\/v1|api)\//, async (route) => {
      const url = route.request().url();
      if (/\/api\/(realtime|session)/.test(url)) return route.continue();
      let hash = 7;
      for (const c of url.replace(/t=\d+/, "")) hash = (hash * 31 + c.charCodeAt(0)) % 9973;
      held++;
      await new Promise((r) => setTimeout(r, 40 + (hash % 10) * 40));
      await route.continue().catch(() => {});
    });
    // Off the app before each visit: what the page before it still does on its own must not interrupt it.
    await page.goto("about:blank");
    if (!warm) {
      // On a dev server the first visit compiles the page and what it asks for, one by one.
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await expect(page.locator(".festival-grid > div").first()).toBeVisible({ timeout: 120_000 });
      await page.waitForTimeout(10_000);
      await page.goto("about:blank");
      warm = true;
    }
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.locator(".festival-grid > div").first()).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(8_000);
    const m = await page.evaluate(() => (window as unknown as { __moves: Moves }).__moves);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `${test.info().project.name}-${name}.png`) });
      console.log(test.info().project.name, name, JSON.stringify(m, null, 1));
    }
    expect(held, "the answers were held back").toBeGreaterThan(5);
    expect(m.cards, "the cards were there").toBeGreaterThan(4);
    expect(m.score, `layout shift (held ${m.held} ms): ${m.log.join(" | ")}`).toBeLessThan(0.02);
    expect(m.far, `"${m.what}" moved (held ${m.held} ms): ${m.log.join(" | ")}`).toBeLessThanOrEqual(4);
  });
}
