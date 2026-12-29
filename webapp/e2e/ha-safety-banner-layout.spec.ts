import { expect, test, type Page } from "@playwright/test";
import { establishSession } from "./session";
import { routeSetting } from "./helpers/route-setting";

/*
  The live safety banner in a browser: a smoke detector and a leak sensor that
  Home Assistant reports as on put a banner at the top of every page — Home
  (today's and a designed one), the room screen and the calendar — above the
  page's own content and clear of the navigation, at 390 px and on a
  1920×1080 wall. Chromium and WebKit both, because WebKit is where a layout
  rule quietly does nothing.

  Home Assistant (its setting and the family's one poll) is stubbed, and so is
  a designed Home for that test (the layouts and this device's row, which
  the browser reads from PostgREST). The service worker is blocked — it
  answers fetches before `page.route` sees them — and every stub counts its
  hits, so a route that never fired cannot be why this is green.

  When the detectors stop, the calm "all clear" strip takes the banner's
  place, in the same spot, and a tap takes it away.

  With SHOT_DIR set it leaves screenshots at 390×844, 1080×1920 and
  1920×1080, light and dark.
*/

const FAMILY_CODE = process.env.FAMILY_CODE ?? "";
test.skip(!FAMILY_CODE, "needs FAMILY_CODE to reach the app");
test.use({ serviceWorkers: "block" });

const now = Date.now();
const ent = (entity_id: string, state: string, attributes: Record<string, unknown>, minutesAgo: number) => ({
  entity_id,
  domain: entity_id.split(".")[0],
  name: String(attributes.friendly_name ?? entity_id),
  state,
  attributes,
  last_changed: new Date(now - minutesAgo * 60_000).toISOString(),
});

const STATES = [
  ent("binary_sensor.layout_kitchen_smoke", "on", { friendly_name: "Kitchen detector", device_class: "smoke" }, 4),
  ent("binary_sensor.layout_washer_leak", "on", { friendly_name: "Washing machine leak sensor", device_class: "moisture" }, 12),
  ent("binary_sensor.layout_front_door", "on", { friendly_name: "Front door", device_class: "door" }, 1),
];

const LAYOUT_ID = "c0ffee00-0000-4000-8000-00000000a1e7";
const LAYOUT = {
  id: LAYOUT_ID,
  family_id: "stub",
  name: "claude-safety-layout",
  width: 1920,
  height: 1080,
  grid: 48,
  items: [],
  home: [
    { id: "clock", widget: "clock", x: 0, y: 0, w: 24, h: 8, text: "L" },
    { id: "weather", widget: "weather", x: 24, y: 0, w: 24, h: 8, text: "M" },
    { id: "tasks", widget: "tasks", x: 0, y: 8, w: 48, h: 16, text: "M" },
  ],
  created_at: new Date(now).toISOString(),
  updated_at: new Date(now).toISOString(),
};

async function stub(page: Page, opts: { designed: boolean; layout?: typeof LAYOUT; statesStatus?: () => number; states?: () => unknown[] }) {
  const hits = { settings: 0, states: 0, layouts: 0, device: 0 };
  const layout = opts.layout ?? LAYOUT;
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
    const status = opts.statesStatus?.() ?? 200;
    if (status !== 200) {
      return route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error: "Could not read the Home Assistant settings" }) });
    }
    return route.fulfill({
      status: 200,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
      body: JSON.stringify({ entities: opts.states?.() ?? STATES, fetchedAt: new Date().toISOString() }),
    });
  });
  if (opts.designed) {
    await page.route(/\/rest\/v1\/layouts\?/, (route) => {
      hits.layouts++;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([layout]) });
    });
    // This device as a kiosk with the layout: the designed Home's own decision.
    await page.route(/\/rest\/v1\/devices\?.*select=id%2Cis_kiosk|\/rest\/v1\/devices\?.*select=id,is_kiosk/, (route) => {
      hits.device++;
      const one = (route.request().headers()["accept"] ?? "").includes("vnd.pgrst.object");
      const row = { id: "stub-device", is_kiosk: true, layout_id: layout.id, has_presence_sensor: false, display_policy: null };
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(one ? row : [row]) });
    });
  }
  return hits;
}

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOT_DIR;
  if (!dir) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.evaluate((s) => {
      if (!document.getElementById("shot-no-transitions")) {
        const style = document.createElement("style");
        style.id = "shot-no-transitions";
        style.textContent = "*,*::before,*::after{transition:none!important;animation:none!important}nextjs-portal{display:none!important}";
        document.head.appendChild(style);
      }
      document.documentElement.classList.remove("light", "dark");
      document.documentElement.classList.add(s);
      document.documentElement.style.colorScheme = s;
    }, scheme);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${dir}/${name}-${scheme}.png` });
  }
}

async function open(page: Page, baseURL: string | undefined, device: string, path: string, ready = page.getByTestId("safety-banner")) {
  await establishSession(page, FAMILY_CODE, device);
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL ?? "http://localhost:3000" }]);
  // The app re-navigates to the same URL a moment after a load; WebKit on the
  // dev server late enough to collide with what follows. Wait for it once.
  const loaded = page.waitForEvent("framenavigated", { timeout: 8_000 }).catch(() => undefined);
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await loaded;
  await page.waitForEvent("framenavigated", { timeout: 8_000 }).catch(() => undefined);
  await expect(ready).toBeVisible({ timeout: 60_000 });
}

const SIZES = [
  { width: 390, height: 844 },
  { width: 1080, height: 1920 },
  { width: 1920, height: 1080 },
];

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

/** The navigation bar on screen at this size (the phone's or the desktop's). */
async function navBox(page: Page): Promise<Box | null> {
  return page.evaluate(() => {
    for (const nav of Array.from(document.querySelectorAll("nav"))) {
      const r = nav.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && getComputedStyle(nav).position === "fixed") return { x: r.x, y: r.y, width: r.width, height: r.height };
    }
    return null;
  });
}

async function checkPlacement(page: Page, what: string) {
  const banner = page.getByTestId("safety-banner");
  await expect(banner).toBeVisible();
  await expect(banner.locator("[data-safety-line]")).toHaveCount(2);
  await expect(banner).toContainText("Smoke");
  await expect(banner).toContainText("Kitchen detector");
  await expect(banner).toContainText("Leak");
  const b = (await banner.boundingBox())!;
  const viewport = page.viewportSize()!;
  // At the top of the screen, the whole width it is given, nothing past the right edge.
  expect(b.y, `${what}: banner at the top`).toBeLessThan(40);
  expect(b.x + b.width, `${what}: inside the screen`).toBeLessThanOrEqual(viewport.width + 0.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 0.5), `${what}: no sideways scroll`).toBe(true);
  // Above the page's own content, not over it.
  const main = (await page.locator("main#main-content").first().boundingBox())!;
  expect(main.y, `${what}: page content below the banner`).toBeGreaterThanOrEqual(b.y + b.height - 0.5);
  // Clear of the navigation bar.
  const nav = await navBox(page);
  expect(nav, `${what}: a navigation bar`).not.toBeNull();
  expect(overlaps(b, nav!), `${what}: banner clear of the nav`).toBe(false);
}

const PAGES = [
  { name: "home", path: "/", ready: 'main [data-festival-anchor="clock"]' },
  { name: "room-screen", path: "/home-automation", ready: "main#main-content" },
  { name: "calendar", path: "/calendar", ready: "main#main-content" },
  // Both skip the screensaver because somebody is using them: not the alarm.
  { name: "settings", path: "/settings", ready: "main#main-content" },
  { name: "games", path: "/games", ready: "main#main-content" },
];

for (const p of PAGES) {
  test(`safety banner on ${p.name}: above the page and clear of the nav, phone to wall`, async ({ page, baseURL }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "sets its own viewports; desktop and webkit cover both engines");
    test.setTimeout(180_000);
    const hits = await stub(page, { designed: false });
    await page.setViewportSize(SIZES[0]);
    await open(page, baseURL, `claude-ha-safety-${testInfo.project.name}`, p.path);
    await expect(page.locator(p.ready).first()).toBeVisible({ timeout: 60_000 });
    const engine = testInfo.project.name === "webkit" ? "webkit" : "chromium";

    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(400);
      await checkPlacement(page, `${p.name} ${size.width}x${size.height}`);
      await shoot(page, `safety-${p.name}-${engine}-${size.width}x${size.height}`);
    }

    // A tap on a line opens that sensor.
    await page.getByTestId("safety-banner").locator("[data-safety-line]").first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("dialog")).toContainText("Washing machine leak sensor");

    expect(hits.settings, "the Home Assistant setting stub was used").toBeGreaterThan(0);
    expect(hits.states, "the family's poll stub was used").toBeGreaterThan(0);
  });
}

test("safety banner on a designed Home: above the layout, the notices strip under it, nothing scrolls", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "sets its own viewports; desktop and webkit cover both engines");
  test.setTimeout(180_000);
  const hits = await stub(page, { designed: true });
  await page.setViewportSize(SIZES[2]);
  await open(page, baseURL, `claude-ha-safety-${testInfo.project.name}`, "/");
  await expect(page.getByTestId("designed-home")).toBeVisible({ timeout: 60_000 });
  const engine = testInfo.project.name === "webkit" ? "webkit" : "chromium";

  let designedSeen = 0;
  // The wall first; a phone-wide screen keeps the responsive Home even with a layout (layouts-home-live).
  for (const size of [...SIZES].reverse()) {
    await page.setViewportSize(size);
    await page.waitForTimeout(800);
    const what = `designed ${size.width}x${size.height}`;
    await checkPlacement(page, what);
    if ((await page.getByTestId("designed-home").count()) === 0) {
      // The layout is a landscape one: a portrait panel or a phone-wide screen draws today's Home instead.
      expect(size.width < 768 || size.height > size.width, `${what}: only portrait or a phone leaves the designed Home`).toBe(true);
      continue;
    }
    designedSeen++;
    const b = (await page.getByTestId("safety-banner").boundingBox())!;
    // The notices strip slides in at the top of the layout, which is under the banner.
    const strip = (await page.getByTestId("home-notices-strip").boundingBox())!;
    expect(strip.y, `${what}: notices strip under the banner`).toBeGreaterThanOrEqual(b.y + b.height - 0.5);
    // The layout is the screen less the banner and the nav: it still does not scroll.
    const home = (await page.getByTestId("designed-home").boundingBox())!;
    const nav = (await navBox(page))!;
    expect(home.y + home.height, `${what}: layout ends at the nav`).toBeLessThanOrEqual(nav.y + 1);
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1), `${what}: nothing scrolls`).toBe(true);
    await shoot(page, `safety-designed-home-${engine}-${size.width}x${size.height}`);
  }

  expect(designedSeen, "the designed Home was measured").toBeGreaterThan(0);
  expect(hits.states, "the family's poll stub was used").toBeGreaterThan(0);
  expect(hits.layouts, "the layouts stub was used").toBeGreaterThan(0);
  expect(hits.device, "the device stub was used").toBeGreaterThan(0);
});

/** The same Home drawn for a portrait wall panel (1080×1920). */
const PORTRAIT_LAYOUT = {
  ...LAYOUT,
  id: "c0ffee00-0000-4000-8000-00000000a1e8",
  name: "claude-safety-layout-portrait",
  width: 1080,
  height: 1920,
  home: [
    { id: "clock", widget: "clock", x: 0, y: 0, w: 48, h: 8, text: "L" },
    { id: "weather", widget: "weather", x: 0, y: 8, w: 48, h: 8, text: "M" },
    { id: "tasks", widget: "tasks", x: 0, y: 16, w: 48, h: 24, text: "M" },
  ],
};

test("safety banner on a portrait designed Home (1080×1920): the layout is one banner shorter, nothing clipped or scrolled", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "sets its own viewport; desktop and webkit cover both engines");
  test.setTimeout(180_000);
  const hits = await stub(page, { designed: true, layout: PORTRAIT_LAYOUT });
  await page.setViewportSize({ width: 1080, height: 1920 });
  await open(page, baseURL, `claude-ha-safety-${testInfo.project.name}`, "/");
  await expect(page.getByTestId("designed-home")).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(800);
  await checkPlacement(page, "designed portrait");
  const b = (await page.getByTestId("safety-banner").boundingBox())!;
  const home = (await page.getByTestId("designed-home").boundingBox())!;
  const nav = (await navBox(page))!;
  expect(home.y, "layout under the banner").toBeGreaterThanOrEqual(b.y + b.height - 0.5);
  expect(home.y + home.height, "layout ends at the nav").toBeLessThanOrEqual(nav.y + 1);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1), "nothing scrolls").toBe(true);
  // Every widget box is inside the layout: none cut off at the bottom by the banner's height.
  const boxes = await page.getByTestId("designed-home").evaluate((el) => {
    const outer = el.getBoundingClientRect();
    const grid = el.querySelector('[data-testid="designed-home-grid"]')!;
    // The placed boxes: LayoutGrid positions each absolutely.
    return Array.from(grid.querySelectorAll<HTMLElement>("*"))
      .filter((n) => n !== grid && getComputedStyle(n).position === "absolute" && n.getBoundingClientRect().height > 0)
      .map((n) => ({ bottom: n.getBoundingClientRect().bottom, limit: outer.bottom }));
  });
  expect(boxes.length, "placed widget boxes").toBeGreaterThan(0);
  for (const box of boxes) expect(box.bottom, "a widget inside the layout").toBeLessThanOrEqual(box.limit + 1);
  const engine = testInfo.project.name === "webkit" ? "webkit" : "chromium";
  await shoot(page, `safety-designed-home-portrait-${engine}-1080x1920`);
  expect(hits.layouts, "the layouts stub was used").toBeGreaterThan(0);
  expect(hits.device, "the device stub was used").toBeGreaterThan(0);
});

test("not confirmed: a failed poll keeps the lines and says so, phone and wall", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "sets its own viewports; desktop and webkit cover both engines");
  test.setTimeout(180_000);
  let status = 200;
  const hits = await stub(page, { designed: false, statesStatus: () => status });
  await page.setViewportSize(SIZES[0]);
  await open(page, baseURL, `claude-ha-safety-${testInfo.project.name}`, "/calendar");
  await expect(page.locator("main#main-content").first()).toBeVisible({ timeout: 60_000 });
  const seenOk = hits.states;
  status = 500;
  // The next poll (10 s) fails.
  await expect(page.getByTestId("safety-banner")).toContainText("isn't reachable", { timeout: 30_000 });
  expect(hits.states).toBeGreaterThan(seenOk);
  const engine = testInfo.project.name === "webkit" ? "webkit" : "chromium";
  for (const size of [SIZES[0], SIZES[2]]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(400);
    await checkPlacement(page, `stale ${size.width}x${size.height}`);
    await shoot(page, `safety-stale-${engine}-${size.width}x${size.height}`);
  }
});

test("detectors not watched: a quiet line above the page, phone to wall, and a faint one over the screensaver", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "sets its own viewports; desktop and webkit cover both engines");
  test.setTimeout(240_000);
  let status = 200;
  let idleAfter = 2;
  const hits = await stub(page, {
    designed: false,
    statesStatus: () => status,
    states: () => STATES.map((s) => ({ ...(s as object), state: "off" })),
  });
  await routeSetting(page, "screensaver", () => ({ value: { screensaverTimeout: idleAfter } }));
  // A timer left over in the family holds the screensaver off.
  await page.route(/\/api\/timers\?/, (route) => route.fulfill({ json: { timers: [] } }));
  // Four minutes without a reading, without waiting them out.
  await page.addInitScript(() => {
    const Real = Date;
    const now = () => Real.now() + ((window as { __later?: number }).__later ?? 0);
    window.Date = new Proxy(Real, {
      construct: (target, args) => (args.length ? Reflect.construct(target, args) : new target(now())),
      get: (target, key) => (key === "now" ? now : Reflect.get(target, key)),
    });
  });
  const outage = async () => {
    const polled = hits.states;
    await expect.poll(() => hits.states, { timeout: 30_000 }).toBeGreaterThan(polled);
    await page.waitForTimeout(500);
    status = 502;
    await page.evaluate(() => void ((window as { __later?: number }).__later = 240_000));
  };
  const engine = testInfo.project.name === "webkit" ? "webkit" : "chromium";

  await page.setViewportSize(SIZES[2]);
  await open(page, baseURL, `claude-ha-unwatched-${testInfo.project.name}`, "/calendar", page.locator("main#main-content").first());
  await outage();
  const pill = page.getByTestId("safety-unwatched-screensaver");
  await expect(pill).toBeVisible({ timeout: 60_000 });
  for (const size of [SIZES[2], SIZES[1]]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(3_000);
    const b = (await pill.boundingBox())!;
    expect(b.x, "inside the screen").toBeGreaterThanOrEqual(0);
    expect(b.x + b.width, "inside the screen").toBeLessThanOrEqual(size.width + 0.5);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/unwatched-saver-${engine}-${size.width}x${size.height}.png` });
  }

  idleAfter = 0;
  status = 200;
  await open(page, baseURL, `claude-ha-unwatched-${testInfo.project.name}`, "/calendar", page.locator("main#main-content").first());
  await outage();
  const strip = page.getByTestId("safety-unwatched");
  await expect(strip).toBeVisible({ timeout: 60_000 });
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(400);
    const what = `unwatched ${size.width}x${size.height}`;
    const b = (await strip.boundingBox())!;
    const main = (await page.locator("main#main-content").first().boundingBox())!;
    expect(b.y, `${what}: at the top`).toBeLessThan(40);
    expect(main.y, `${what}: page content below it`).toBeGreaterThanOrEqual(b.y + b.height - 0.5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 0.5), `${what}: no sideways scroll`).toBe(true);
    expect(overlaps(b, (await navBox(page))!), `${what}: clear of the nav`).toBe(false);
    await shoot(page, `unwatched-${engine}-${size.width}x${size.height}`);
  }
});

const PROPOSAL = {
  rooms: [
    { areaId: "kitchen", name: "Kitchen", existingRoomId: "r1", assign: [{ catalogueItemId: "1", title: "Kettle" }, { catalogueItemId: "2", title: "Kitchen spots" }] },
    {
      areaId: "living",
      name: "Living room",
      assign: ["Sofa lamp", "TV plug", "Floor lamp", "Ceiling light", "Bookshelf strip", "Window blinds", "Soundbar", "Reading light"].map((title, i) => ({ catalogueItemId: `l${i}`, title })),
    },
    { areaId: "hall", name: "Hall", existingRoomId: "r2", assign: [] },
    { areaId: "garden", name: "Garden", assign: [] },
    { areaId: "bath", name: "Bathroom", assign: [{ catalogueItemId: "b1", title: "Mirror light" }] },
  ],
  unassignedAreas: 2,
};

test("in Settings with a dialog open: the banner stays above the dimming, and the dialog still takes every click", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "sets its own viewports; desktop and webkit cover both engines");
  test.setTimeout(180_000);
  const hits = await stub(page, { designed: false });
  let proposals = 0;
  await page.route(/\/api\/catalogue\/import-rooms\?/, (route) => {
    proposals++;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(PROPOSAL) });
  });
  await page.setViewportSize(SIZES[2]);
  await open(page, baseURL, `claude-ha-safety-${testInfo.project.name}`, "/settings/catalogue");
  const engine = testInfo.project.name === "webkit" ? "webkit" : "chromium";
  await page.getByRole("button", { name: /Fill in rooms/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("li").first()).toBeVisible({ timeout: 30_000 });

  for (const size of [SIZES[2], SIZES[1]]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(500);
    const what = `dialog ${size.width}x${size.height}`;
    // Above the overlay, in the same stacking order the page uses.
    const z = await page.evaluate(() => {
      const banner = document.querySelector('[data-testid="safety-banner"]')!;
      const overlay = Array.from(document.querySelectorAll<HTMLElement>("[data-state=open]")).find(
        (el) => getComputedStyle(el).position === "fixed" && el.getAttribute("role") !== "dialog",
      );
      return { banner: Number(getComputedStyle(banner).zIndex), overlay: overlay ? Number(getComputedStyle(overlay).zIndex) : null };
    });
    expect(z.overlay, `${what}: an overlay`).not.toBeNull();
    expect(z.banner, `${what}: banner above the overlay`).toBeGreaterThan(z.overlay!);
    // The dialog is clear of the banner, and a click on its title lands in the dialog.
    const b = (await page.getByTestId("safety-banner").boundingBox())!;
    const d = (await dialog.boundingBox())!;
    expect(d.y, `${what}: dialog below the banner`).toBeGreaterThanOrEqual(b.y + b.height - 0.5);
    const hit = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[role="dialog"]'), { x: d.x + d.width / 2, y: d.y + 12 });
    expect(hit, `${what}: the dialog's top takes the click`).toBe(true);
    await shoot(page, `safety-settings-import-dialog-${engine}-${size.width}x${size.height}`);
  }
  // Still usable: Cancel closes it.
  await dialog.getByRole("button", { name: "Cancel" }).first().click();
  await expect(dialog).toHaveCount(0);
  expect(proposals, "the proposal stub was used").toBeGreaterThan(0);
  expect(hits.states, "the family's poll stub was used").toBeGreaterThan(0);
});

test("the room import at 390 px under the banner: a room you have is text, and a fade says the list goes on", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "sets its own viewports; desktop and webkit cover both engines");
  test.setTimeout(180_000);
  const hits = await stub(page, { designed: false });
  let proposals = 0;
  await page.route(/\/api\/catalogue\/import-rooms\?/, (route) => {
    proposals++;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(PROPOSAL) });
  });
  await page.setViewportSize(SIZES[0]);
  await open(page, baseURL, `claude-ha-safety-${testInfo.project.name}`, "/settings/catalogue");
  const engine = testInfo.project.name === "webkit" ? "webkit" : "chromium";
  await page.getByRole("button", { name: /Fill in rooms/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("li").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(500);
  // Kitchen exists: its name is text, with no field to type in. Living room is new: a field.
  await expect(dialog.locator('li[data-area="kitchen"] input[type="text"], li[data-area="kitchen"] input:not([type])')).toHaveCount(0);
  await expect(dialog.locator('li[data-area="kitchen"] [data-room-name]')).toHaveText("Kitchen");
  await expect(dialog.locator('li[data-area="living"] input')).toHaveCount(1);
  // At 390x844 under a banner the five rooms do not fit: the cue shows, and goes at the end.
  const cue = dialog.locator("[data-import-scroll-cue]");
  await expect(cue).toBeVisible();
  await shoot(page, `safety-import-cue-${engine}-390x844`);
  await dialog.locator("[data-import-list]").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(cue).toHaveCount(0);
  await shoot(page, `safety-import-end-${engine}-390x844`);
  expect(proposals).toBeGreaterThan(0);
  expect(hits.states).toBeGreaterThan(0);
});

const LONG = "Upstairs bathroom floor water leak detector behind the washing machine";

test("long sensor names wrap to two lines at 390 px, in the banner and in the all clear, with time and label whole", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "sets its own viewports; desktop and webkit cover both engines");
  test.setTimeout(180_000);
  let live = true;
  const stopped = new Date(now + 60_000).toISOString();
  const long = ent("binary_sensor.layout_long_leak", "on", { friendly_name: LONG, device_class: "moisture" }, 3);
  const hits = await stub(page, {
    designed: false,
    states: () => (live ? [STATES[0], long] : [{ ...STATES[0], state: "off", last_changed: stopped }, { ...long, state: "off", last_changed: stopped }]),
  });
  await page.setViewportSize(SIZES[0]);
  await open(page, baseURL, `claude-ha-safety-${testInfo.project.name}`, "/calendar");
  await expect(page.locator("main#main-content").first()).toBeVisible({ timeout: 60_000 });
  const engine = testInfo.project.name === "webkit" ? "webkit" : "chromium";

  const banner = page.getByTestId("safety-banner");
  const title = banner.locator("[data-safety-title]").nth(1);
  await expect(title).toContainText(LONG);
  const lines = (sel: ReturnType<Page["locator"]>) =>
    sel.evaluate((el) => {
      const lh = parseFloat(getComputedStyle(el).lineHeight);
      return { lines: Math.round(el.getBoundingClientRect().height / lh), clamped: el.scrollHeight > el.clientHeight + 1, right: el.getBoundingClientRect().right };
    });
  const t = await lines(title);
  expect(t.lines, "the banner name takes a second line").toBe(2);
  expect(t.right, "inside the screen").toBeLessThanOrEqual(390.5);
  await expect(banner.locator("[data-safety-line]").nth(1)).toContainText("ago");
  await shoot(page, `safety-long-name-banner-${engine}-390x844`);

  live = false;
  const strip = page.getByTestId("safety-all-clear");
  await expect(strip).toBeVisible({ timeout: 30_000 });
  const text = strip.locator("[data-all-clear-text]").nth(1);
  const a = await lines(text);
  expect(a.lines, "the all clear name wraps to two lines, not one cut mid-word").toBe(2);
  const time = await strip.locator("[data-all-clear-time]").nth(1).evaluate((el) => ({ clipped: el.scrollWidth > el.clientWidth + 0.5, w: el.getBoundingClientRect().width }));
  expect(time.clipped).toBe(false);
  expect(time.w).toBeGreaterThan(0);
  await expect(strip).toContainText("All clear");
  expect(hits.states).toBeGreaterThan(0);
  await shoot(page, `safety-long-name-clear-${engine}-390x844`);
});

test("on a notched screen the banner offset includes the safe-area top, so a top sheet clears the banner", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "sets its own viewports; desktop and webkit cover both engines");
  test.setTimeout(180_000);
  const hits = await stub(page, { designed: false });
  await page.setViewportSize(SIZES[0]);
  await page.addInitScript(() => {
    // A headless browser reports env(safe-area-inset-top) as 0; --safe-top is what the app reads.
    const style = document.createElement("style");
    style.textContent = ":root{--safe-top:44px !important}";
    document.addEventListener("DOMContentLoaded", () => document.head.appendChild(style));
  });
  await open(page, baseURL, `claude-ha-safety-${testInfo.project.name}`, "/calendar");
  await expect(page.locator("main#main-content").first()).toBeVisible({ timeout: 60_000 });
  expect(hits.states).toBeGreaterThan(0);
  const r = await page.evaluate(() => {
    const banner = document.querySelector('[data-testid="safety-banner"]')!.getBoundingClientRect();
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;left:0;width:10px;height:10px;top:var(--safety-banner-offset,0px)";
    document.body.appendChild(probe);
    const top = probe.getBoundingClientRect().top;
    probe.remove();
    return { bannerTop: banner.top, bannerBottom: banner.bottom, probeTop: top, safeTop: getComputedStyle(document.documentElement).getPropertyValue("--safe-top") };
  });
  expect(r.bannerTop, "the banner sits below the notch").toBeGreaterThanOrEqual(43.5);
  expect(r.probeTop, "what a top-pinned sheet uses starts exactly at the banner's bottom").toBeCloseTo(r.bannerBottom, 0);
  const engine = testInfo.project.name === "webkit" ? "webkit" : "chromium";
  await shoot(page, `safety-notch-${engine}-390x844`);
});

test("all clear: when the alarms stop a calm strip takes the banner's place, phone to wall, and a tap dismisses it", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "sets its own viewports; desktop and webkit cover both engines");
  test.setTimeout(180_000);
  let live = true;
  const stopped = new Date(now + 60_000).toISOString();
  const hits = await stub(page, {
    designed: false,
    states: () => (live ? STATES : STATES.map((e) => (e.attributes.device_class === "door" ? e : { ...e, state: "off", last_changed: stopped }))),
  });
  await page.setViewportSize(SIZES[0]);
  await open(page, baseURL, `claude-ha-safety-${testInfo.project.name}`, "/calendar");
  await expect(page.locator("main#main-content").first()).toBeVisible({ timeout: 60_000 });
  const seenLive = hits.states;
  live = false;
  // The next poll (10 s) answers both detectors off.
  const strip = page.getByTestId("safety-all-clear");
  await expect(strip).toBeVisible({ timeout: 30_000 });
  expect(hits.states).toBeGreaterThan(seenLive);
  await expect(page.getByTestId("safety-banner")).toHaveCount(0);
  await expect(strip).toHaveAttribute("role", "status");
  await expect(strip).toContainText("All clear");
  await expect(strip.locator("[data-all-clear-line]")).toHaveCount(2);
  // The name says leak already; the kitchen detector's doesn't say smoke.
  await expect(strip.locator("[data-all-clear-text]")).toHaveText(["Washing machine leak sensor stopped", "Smoke (Kitchen detector) stopped"]);
  await expect(strip.locator("[data-all-clear-time]")).toHaveText([/^\d{1,2}:\d{2}/, /^\d{1,2}:\d{2}/]);
  const engine = testInfo.project.name === "webkit" ? "webkit" : "chromium";
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(400);
    const what = `all clear ${size.width}x${size.height}`;
    const b = (await strip.boundingBox())!;
    expect(b.y, `${what}: at the top`).toBeLessThan(40);
    expect(b.x + b.width, `${what}: inside the screen`).toBeLessThanOrEqual(size.width + 0.5);
    const main = (await page.locator("main#main-content").first().boundingBox())!;
    expect(main.y, `${what}: page content below the strip`).toBeGreaterThanOrEqual(b.y + b.height - 0.5);
    const nav = await navBox(page);
    expect(nav, `${what}: a navigation bar`).not.toBeNull();
    expect(overlaps(b, nav!), `${what}: strip clear of the nav`).toBe(false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 0.5), `${what}: no sideways scroll`).toBe(true);
    // Every time whole and on screen: a narrow screen cuts the words, never the time.
    const times = await strip.locator("[data-all-clear-time]").evaluateAll((els) =>
      els.map((el) => ({ right: el.getBoundingClientRect().right, clipped: el.scrollWidth > el.clientWidth + 0.5, width: el.getBoundingClientRect().width })),
    );
    for (const time of times) {
      expect(time.width, `${what}: a time is drawn`).toBeGreaterThan(0);
      expect(time.clipped, `${what}: the time is whole`).toBe(false);
      expect(time.right, `${what}: the time is inside the strip`).toBeLessThanOrEqual(b.x + b.width);
    }
    await shoot(page, `safety-all-clear-${engine}-${size.width}x${size.height}`);
  }
  await strip.click();
  await expect(strip).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--safety-banner-h"))).toBe("");
});

test("a burglar alarm: the same banner in its own words, phone to wall, and a switch of its own in Settings", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "sets its own viewports; desktop and webkit cover both engines");
  test.setTimeout(240_000);
  const engine = testInfo.project.name === "webkit" ? "webkit" : "chromium";
  await stub(page, { designed: false, states: () => [ent("alarm_control_panel.layout_house", "triggered", { friendly_name: "House alarm" }, 1)] });
  await page.setViewportSize(SIZES[0]);
  await open(page, baseURL, `claude-ha-safety-${testInfo.project.name}`, "/");
  await expect(page.locator(".festival-grid")).toBeVisible({ timeout: 60_000 });
  const banner = page.getByTestId("safety-banner");
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expect(banner).toContainText("Burglar alarm");
    await expect(banner).toContainText("House alarm");
    const main = (await page.locator("main#main-content").first().boundingBox())!;
    const b = (await banner.boundingBox())!;
    expect(main.y).toBeGreaterThanOrEqual(b.y + b.height - 0.5);
    await shoot(page, `burglar-home-${engine}-${size.width}x${size.height}`);
  }
  // Its details open, with nothing to disarm it by.
  await banner.locator("[data-safety-line]").click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("House alarm");
  await expect(sheet.getByRole("button", { name: /disarm/i })).toHaveCount(0);

  await page.goto("about:blank");
  await page.goto("/settings/homeassistant", { waitUntil: "domcontentloaded" });
  const own = page.getByRole("switch", { name: "Burglar alarm: Show on every screen" });
  await expect(own).toBeChecked({ timeout: 90_000 });
  await expect(page.getByRole("switch", { name: "Smoke, leak and gas alarms: Show on every screen" })).toBeChecked();
  for (const size of SIZES.slice(0, 2)) {
    await page.setViewportSize(size);
    await own.scrollIntoViewIfNeeded();
    await shoot(page, `burglar-settings-${engine}-${size.width}x${size.height}`);
  }
});
