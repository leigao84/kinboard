import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { dbContainer } from "./whole-database";
import { createOwnFamily, deleteOwnFamilies } from "./helpers/own-family";
import { establishSession } from "./session";

/*
  Notifications and toasts must not lie on top of each other or of the
  navigation, on a phone (390×844 under a 59 px status bar) and a desktop
  (1440×900). Measured with bounding boxes, in Chromium and WebKit.

  What this guards, each one seen on main before the fix:

  - The bell's sheet: every row is `min-h-[48px]` inside a fixed-height flex
    column. An explicit min-height replaces a flex item's automatic minimum,
    so the rows shrank to 48 px and their text ran 20–150 px over the rows
    below. Each row's text must stay inside its row.
  - The body's `line-clamp-2` did nothing, because `block` on the same element
    overrode the clamp's display. The body must be at most two lines.
  - On a phone the sheet is pinned to the bottom at 85vh, and the live safety
    banner (z-60, above every sheet) covered its title, "mark all read" and
    close button once it had two lines. The sheet must start below it, and
    so must the phone's "More" sheet, which had its own 80vh cap.
  - Toasts stood 16 px (phone) or 24 px (desktop) from the bottom, on the
    navigation bar, and took the taps meant for its tabs and the bell. A
    toast must clear the navigation and the corner where a floating button
    stands, and the bell must still be what is under its own centre.

  A family of its own; Home Assistant's setting and poll are stubbed for the
  safety banner, with the service worker blocked so the stubs are what
  answers, and the stubs count their hits.
*/

const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "needs FAMILY_CODE and a running stack");
test.use({ serviceWorkers: "block" });

// One family per worker: createOwnFamily removes any family under its prefix
// first, so two workers sharing one prefix would delete each other's.
let prefix = "";
const DEVICE = "claude-notification-overlaps";
const INSET = 59;
let joinCode = "";
let familyId = "";

const psql = (sql: string): string =>
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", sql], {
    encoding: "utf8",
  }).trim();
const quoted = (v: string) => `'${v.replace(/'/g, "''")}'`;

const LONG_TITLE = "Erinnerung: Elternabend der Klasse 4b in der Aula der Grundschule am Donnerstag mit Anmeldung bis morgen";
const LONG_BODY =
  "Bitte denkt daran, die Unterschrift für den Ausflug zum Tierpark mitzubringen, außerdem werden Kuchen für den Basar gesucht und die Elternvertretung neu gewählt. Wer nicht kommen kann, sagt bitte vorher Bescheid.";
const UNBROKEN = `Einwortohneleerzeichendasnichtumbrechenkann_${"x".repeat(60)}`;
const ROWS: Array<[string, string, number, boolean]> = [
  [LONG_TITLE, LONG_BODY, 1, false],
  ["Einkauf erledigt", "Milch, Brot", 3, false],
  [UNBROKEN, UNBROKEN, 8, false],
  ["Termin in 15 Minuten", LONG_BODY, 30, false],
  ["Neue Nachricht", "Kommst du heute früher?", 90, true],
  [LONG_TITLE, "", 200, true],
  ["Müll morgen", LONG_BODY, 600, true],
  ["Aufgabe fällig", LONG_BODY, 3000, false],
];

const SIZES = [
  { name: "phone", width: 390, height: 844, inset: INSET },
  { name: "desktop", width: 1440, height: 900, inset: 0 },
];

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const DETECTORS = [
  { entity_id: "binary_sensor.e2e_kitchen_smoke", domain: "binary_sensor", name: "Kitchen detector", state: "on", attributes: { friendly_name: "Kitchen detector", device_class: "smoke" }, last_changed: minutesAgo(4) },
  { entity_id: "binary_sensor.e2e_washer_leak", domain: "binary_sensor", name: "Washing machine leak sensor", state: "on", attributes: { friendly_name: "Washing machine leak sensor", device_class: "moisture" }, last_changed: minutesAgo(12) },
];

test.beforeAll(() => {
  prefix = `e2e-notification-overlaps-w${test.info().workerIndex}-`;
  const own = createOwnFamily(prefix);
  joinCode = own.joinCode;
  familyId = own.id;
});

test.afterAll(() => {
  if (prefix) deleteOwnFamilies(prefix);
});

async function session(page: Page): Promise<string> {
  await establishSession(page, joinCode, `${DEVICE}-w${test.info().workerIndex}`);
  const cookie = (await page.context().cookies()).find((c) => c.name === "tiedenwerk-family");
  const deviceId = (JSON.parse(decodeURIComponent(cookie?.value ?? "{}")) as { state?: { device?: { id?: string } } }).state?.device?.id;
  expect(deviceId, "the session names this device").toMatch(/^[0-9a-f-]{36}$/);
  psql(`DELETE FROM device_notifications WHERE device_id = ${quoted(deviceId!)}`);
  for (const [title, body, ago, read] of ROWS) {
    psql(`INSERT INTO device_notifications (family_id, device_id, title, body, url, created_at, read_at)
      VALUES (${quoted(familyId)}, ${quoted(deviceId!)}, ${quoted(title)}, ${quoted(body)}, '/todos', now() - interval '${ago} minutes', ${read ? "now()" : "NULL"})`);
  }
  return deviceId!;
}

async function stubSafety(page: Page) {
  const hits = { settings: 0, states: 0 };
  await page.route(/\/api\/settings\?.*key=home_assistant(&|$)/, (route) => {
    hits.settings++;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ value: { url: "http://home-assistant.invalid:8123", access_token: "e2e-not-a-token", dashboards: [] } }),
    });
  });
  await page.route(/\/api\/homeassistant\/family-states\?/, (route) => {
    hits.states++;
    return route.fulfill({
      status: 200,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
      body: JSON.stringify({ entities: DETECTORS, fetchedAt: new Date().toISOString() }),
    });
  });
  return hits;
}

async function open(page: Page, path: string, inset: number) {
  for (let attempt = 0; ; attempt++) {
    try {
      await page.goto(path, { waitUntil: "domcontentloaded", timeout: 60_000 });
      break;
    } catch (error) {
      if (attempt >= 2) throw error;
      await page.waitForTimeout(2_500);
    }
  }
  await page.waitForSelector("main:not([aria-busy=true])", { timeout: 30_000 }).catch(() => {});
  // The client-side re-navigation after each load (WebKit's comes late).
  await page.waitForTimeout(2_500);
  if (inset) await page.evaluate((v) => document.documentElement.style.setProperty("--safe-top", `${v}px`), inset);
}

interface Box { top: number; bottom: number; left: number; right: number }
const intersects = (a: Box, b: Box) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

// Plain JS in a string: transpilers that wrap functions in helpers break functions handed to page.evaluate.
const MEASURE_ROWS = `(() => {
  const box = (r) => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });
  const rows = [...document.querySelectorAll("[data-testid=notification-sheet] [data-testid=notification-row]")];
  return rows.map((row) => {
    const r = row.getBoundingClientRect();
    const spills = [];
    for (const el of row.querySelectorAll("span, time")) {
      const b = el.getBoundingClientRect();
      if (b.height < 1 || el.closest(".sr-only")) continue;
      if (b.bottom > r.bottom + 1 || b.right > r.right + 1 || b.top < r.top - 1) spills.push(Math.round(b.bottom - r.bottom) + "px past the row: " + (el.textContent || "").slice(0, 30));
    }
    const body = row.querySelector(".line-clamp-2, .line-clamp-1");
    let bodyLines = 0;
    if (body) {
      const s = getComputedStyle(body);
      bodyLines = Math.round(body.getBoundingClientRect().height / parseFloat(s.lineHeight));
    }
    return { box: box(r), spills, bodyLines, title: (row.textContent || "").slice(0, 40) };
  });
})()`;

for (const size of SIZES) {
  test(`${size.name}: the bell's rows keep their text inside them, and the sheet clears the safety banner`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: size.width, height: size.height });
    await session(page);
    const hits = await stubSafety(page);
    await open(page, "/", size.inset);

    const banner = page.getByTestId("safety-banner");
    await expect(banner, "two detectors put up the banner").toBeVisible({ timeout: 30_000 });
    expect(hits.states, "the Home Assistant poll was the stub").toBeGreaterThan(0);

    const bell = page.locator("[data-testid=notification-bell]:visible").first();
    await expect(bell).toHaveAttribute("aria-label", /5/, { timeout: 30_000 });
    await bell.click();
    const sheet = page.getByTestId("notification-sheet");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId("notification-row")).toHaveCount(ROWS.length);
    await page.waitForTimeout(700); // the slide-in

    const rows = (await page.evaluate(MEASURE_ROWS)) as Array<{ box: Box; spills: string[]; bodyLines: number; title: string }>;
    expect(rows).toHaveLength(ROWS.length);
    for (const [i, row] of rows.entries()) {
      expect(row.spills, `row ${i} (${row.title}) keeps its text inside it`).toEqual([]);
      expect(row.bodyLines, `row ${i} (${row.title}) shows at most two lines of body`).toBeLessThanOrEqual(2);
      for (const other of rows.slice(i + 1)) {
        expect(intersects(row.box, other.box), `row ${i} (${row.title}) and "${other.title}" overlap`).toBe(false);
      }
    }

    const bannerBox = (await banner.boundingBox())!;
    const sheetBox = (await sheet.boundingBox())!;
    expect(bannerBox.y, "the banner sits below the top inset").toBeGreaterThanOrEqual(size.inset - 0.5);
    expect(sheetBox.y, "the sheet starts below the safety banner, which stands above every sheet").toBeGreaterThanOrEqual(bannerBox.y + bannerBox.height - 0.5);
    // What is drawn at the close button's centre is the close button.
    const close = sheet.getByRole("button", { name: /schließen|close/i }).first();
    const c = (await close.boundingBox())!;
    const onTop = await page.evaluate(([x, y]) => {
      const el = document.elementFromPoint(x, y);
      return !!el?.closest("[data-testid=notification-sheet]");
    }, [c.x + c.width / 2, c.y + c.height / 2]);
    expect(onTop, "the sheet's close button is not covered").toBe(true);
  });

  test(`${size.name}: a toast stands above the navigation and the floating button, and the bell stays tappable`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: size.width, height: size.height });
    await session(page);
    // The Google settings page raises a real error toast for ?error=… (the OAuth callback).
    await open(page, "/settings/google?error=e2e-notification-overlaps", size.inset);
    const toast = page.locator("[data-sonner-toast]").first();
    await expect(toast, "the page raised its toast").toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(600); // the slide-in

    const nav = page.locator("nav[aria-label]:visible").last();
    const navBox = (await nav.boundingBox())!;
    const toastBox = (await toast.boundingBox())!;
    const t: Box = { top: toastBox.y, bottom: toastBox.y + toastBox.height, left: toastBox.x, right: toastBox.x + toastBox.width };
    const n: Box = { top: navBox.y, bottom: navBox.y + navBox.height, left: navBox.x, right: navBox.x + navBox.width };
    expect(intersects(t, n), `the toast (bottom ${Math.round(t.bottom)}) lies on the navigation (top ${Math.round(n.top)})`).toBe(false);

    // Where a floating button stands, by its own classes (fab.tsx).
    const fab = (await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.className = "fab-above-nav fixed right-4 h-14 w-14";
      document.body.appendChild(probe);
      const r = probe.getBoundingClientRect();
      probe.remove();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    })) as Box;
    expect(fab.bottom, "the probe stands above the navigation, as a FAB does").toBeLessThanOrEqual(n.top + 0.5);
    expect(intersects(t, fab), `the toast (bottom ${Math.round(t.bottom)}) lies on the floating button (top ${Math.round(fab.top)})`).toBe(false);

    // The bell is what a tap at its centre reaches, toast or not.
    const bell = page.locator("[data-testid=notification-bell]:visible").first();
    const b = (await bell.boundingBox())!;
    const reached = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest("[data-testid=notification-bell]"), [b.x + b.width / 2, b.y + b.height / 2]);
    expect(reached, "a tap on the bell reaches the bell").toBe(true);
  });
}

test("phone: the overview of pages clears the safety banner too", async ({ page }) => {
  test.setTimeout(180_000);
  // A phone turned sideways (iPhone SE, 667×375): the list is taller than the
  // room under the banner, so an 80vh cap of its own would reach up beneath it.
  await page.setViewportSize({ width: 667, height: 375 });
  await session(page);
  const hits = await stubSafety(page);
  await open(page, "/", INSET);
  const banner = page.getByTestId("safety-banner");
  await expect(banner, "two detectors put up the banner").toBeVisible({ timeout: 30_000 });
  expect(hits.states, "the Home Assistant poll was the stub").toBeGreaterThan(0);

  await page.getByRole("navigation").getByRole("button", { name: /^(Alle Seiten|All pages)/ }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(700); // the slide-in
  const bannerBox = (await banner.boundingBox())!;
  const sheetBox = (await sheet.boundingBox())!;
  expect(sheetBox.y, "the overview starts below the safety banner").toBeGreaterThanOrEqual(bannerBox.y + bannerBox.height - 0.5);
});
