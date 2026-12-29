import { test, expect, request as pwRequest, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { postJoin } from "./session";
import { psql, psqlRow, sqlText } from "./helpers/assistant-connect";
import { builtInHome } from "../src/lib/layouts/built-in";
import { homeArea } from "../src/lib/layouts/home-area";

/**
 * A designed Home away from the size it was drawn for, and leaving its
 * editor (#912), in a browser: the cards a tablet keeps, the ones Settings
 * names, the appointments that are over, the family's own cards as the
 * starting point, and a canvas and a way out that do nothing by accident. In
 * a family of its own, removed afterwards. Needs the stack (FAMILY_CODE).
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE and a running stack");
test.describe.configure({ mode: "serial" });

const BASE = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";
let P = "claude-other-sizes-";
let famId = "";
let deviceId = "";
let layoutId = "";
let emptyId = "";
let api: APIRequestContext;
let family: Record<string, unknown>;
let device: Record<string, unknown>;

function purge(ids: string[]) {
  for (const id of ids.filter(Boolean)) {
    const fam = sqlText(id);
    psql(`DELETE FROM devices WHERE family_id = ${fam}`);
    psql(`DELETE FROM layouts WHERE family_id = ${fam}`);
    psql(`DELETE FROM settings WHERE family_id = ${fam}`);
    psql(`SET kinboard.hard_delete = 'on'; DELETE FROM people WHERE family_id = ${fam}`);
    psql(`DELETE FROM families WHERE id = ${fam}`);
  }
}

test.beforeAll(async ({}, info) => {
  test.setTimeout(120_000);
  P = `claude-other-sizes-${info.project.name}-`;
  purge(psql(`SELECT string_agg(id::text, ',') FROM families WHERE name LIKE '${P}%'`).split(","));
  const code = `OS${randomBytes(4).toString("hex").toUpperCase()}`;
  famId = psqlRow(`INSERT INTO families (name, join_code, setup_completed) VALUES ('${P}family', '${code}', true) RETURNING id`);
  psql(`INSERT INTO settings (family_id, key, value) VALUES ('${famId}', 'screensaver', '{"screensaverTimeout":0}'::jsonb)`);
  psqlRow(`INSERT INTO people (family_id, name, color, is_child) VALUES ('${famId}', 'Mia', '#ff8800', true) RETURNING id`);
  const calendar = psqlRow(`INSERT INTO calendars (family_id, name, color) VALUES ('${famId}', '${P}cal', '#3b82f6') RETURNING id`);
  const now = Date.now();
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  psql(`INSERT INTO events (calendar_id, title, start_at, end_at) VALUES
    ('${calendar}', 'Over', '${at(-2)}', '${at(-1)}'),
    ('${calendar}', 'Running', '${at(-1)}', '${at(24 * 60)}'),
    ('${calendar}', 'Later', '${at(26 * 60)}', '${at(27 * 60)}')`);
  api = await pwRequest.newContext({ baseURL: BASE });
  const res = await postJoin(api, { joinCode: code, hardwareId: `${P}${now}`, deviceName: `${P}desk` });
  expect(res.ok(), await res.text()).toBe(true);
  const body = (await res.json()) as { family: Record<string, unknown>; device: { id: string } & Record<string, unknown> };
  family = body.family;
  device = body.device;
  deviceId = body.device.id;
  const area = homeArea(1920, 1080);
  const insert = (name: string, home: unknown) =>
    psqlRow(`INSERT INTO layouts (family_id, name, width, height, grid, home) VALUES ('${famId}', '${P}${name}', 1920, 1080, 48, ${sqlText(JSON.stringify(home))}::jsonb) RETURNING id`);
  layoutId = insert("home", builtInHome(area.width, area.height));
  emptyId = insert("empty", []);
});

test.afterAll(async () => {
  purge([famId]);
  await api?.dispose();
});

async function open(browser: Browser, path: string, size = { width: 1440, height: 900 }): Promise<Page> {
  const ctx = await browser.newContext({ viewport: size, serviceWorkers: "block", reducedMotion: "reduce", locale: "en-GB", storageState: await api.storageState() });
  await ctx.addCookies([
    { name: "tiedenwerk-family", value: encodeURIComponent(JSON.stringify({ state: { family, device }, version: 0 })), url: BASE },
  ]);
  const page = await ctx.newPage();
  await page.addInitScript((id) => {
    sessionStorage.setItem("tiedenwerk_settings_unlock", JSON.stringify({ familyId: id, at: Date.now() }));
    const hide = () => {
      const el = document.createElement("style");
      el.textContent = "nextjs-portal{display:none!important}";
      document.head.appendChild(el);
    };
    if (document.head) hide();
    else document.addEventListener("DOMContentLoaded", hide);
  }, famId);
  await page.goto(path, { waitUntil: "domcontentloaded" });
  return page;
}

const screenSql = (w: number, h: number) =>
  `'{"viewportWidth":${w},"viewportHeight":${h},"screenWidth":${w},"screenHeight":${h},"pixelRatio":1}'::jsonb`;

/** The editor of a layout on its Home face. */
async function openHomeEditor(browser: Browser, id: string) {
  const page = await open(browser, `/settings/layouts/${id}`);
  await expect(page.getByTestId("editor-canvas")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("editor-surface-home").click();
  await expect(page.getByTestId("editor-canvas")).toHaveAttribute("data-surface", "home");
  return page;
}

/** One change on the canvas: the weather box taken away. */
async function change(page: Page) {
  await page.locator('[data-item-id="weather"]').focus();
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("layout-editor")).toHaveAttribute("data-dirty", "true");
}

test("a tablet on a layout drawn for a wall keeps its cards, and the events card shows no appointment that is over", async ({ browser }) => {
  // The first page of the run; a dev server still has to compile it.
  test.setTimeout(150_000);
  psql(`UPDATE devices SET is_kiosk = true, layout_id = '${layoutId}' WHERE id = '${deviceId}'`);
  const page = await open(browser, "/", { width: 1180, height: 820 });
  await expect(page.getByTestId("designed-home")).toBeVisible({ timeout: 120_000 });
  for (const card of ["weather", "upcomingEvents", "schedule", "mealPlan"]) await expect(page.locator(`[data-layout-id="${card}"]`), card).toBeVisible();
  const events = page.getByTestId("home-widget-upcomingEvents");
  await expect(events).toContainText("Running", { timeout: 30_000 });
  await expect(events).not.toContainText("Over");
  await page.context().close();
});

test("today's Home leaves out an appointment that is over, too", async ({ browser }) => {
  psql(`UPDATE devices SET is_kiosk = false, layout_id = NULL WHERE id = '${deviceId}'`);
  const page = await open(browser, "/");
  const card = page.locator(".festival-grid > *").filter({ has: page.locator('a[href^="/calendar?event="]') }).first();
  await expect(card).toContainText("Running", { timeout: 60_000 });
  await expect(card).toContainText("Later");
  await expect(card).not.toContainText("Over");
  await page.context().close();
});

test("Settings names the Home widgets a screen has no room for, by device and under the default", async ({ browser }) => {
  // A screen of its own: the one these pages run on reports its real size.
  psql(`INSERT INTO devices (family_id, name, hardware_id, is_kiosk, screen) VALUES ('${famId}', '${P}tablet', '${P}tablet-${Date.now()}', true, ${screenSql(1024, 768)})`);
  psql(`INSERT INTO settings (family_id, key, value) VALUES ('${famId}', 'layout_defaults', '{"portrait":null,"landscape":"${layoutId}"}'::jsonb)`);
  const page = await open(browser, "/settings/devices");
  await expect(page.getByTestId("device-layout-dropped-home")).toHaveText("No room on this screen’s Home for: Date and week", { timeout: 60_000 });
  await page.context().close();
  const list = await open(browser, "/settings/layouts");
  await expect(list.getByTestId("default-landscape-dropped-home")).toHaveText(`${P}tablet: no room on Home for Date and week`, { timeout: 60_000 });
  psql(`DELETE FROM settings WHERE family_id = '${famId}' AND key = 'layout_defaults'`);
  await list.context().close();
});

test("the editor starts from the family's own cards, and nothing on its canvas takes the keyboard", async ({ browser }) => {
  psql(`INSERT INTO settings (family_id, key, value) VALUES ('${famId}', 'widget_visibility', '{"weather":false,"mealPlan":false,"timers":true}'::jsonb)`);
  const page = await openHomeEditor(browser, emptyId);
  await expect(page.locator('[data-item-id="upcomingEvents"]')).toBeVisible();
  await expect(page.locator('[data-item-id="weather"]')).toHaveCount(0);
  await expect(page.locator('[data-item-id="mealPlan"]')).toHaveCount(0);
  // Every control in the boxes refuses the focus; the boxes themselves take it.
  const took = await page.locator("[data-editor-box]").evaluateAll((boxes) =>
    boxes.flatMap((box) =>
      [...box.querySelectorAll<HTMLElement>("a[href], button, input, [tabindex]")].filter((el) => {
        el.focus();
        return document.activeElement === el;
      }),
    ).map((el) => el.outerHTML.slice(0, 80)),
  );
  expect(await page.locator("[data-editor-box] a[href], [data-editor-box] button").count(), "controls to check").toBeGreaterThan(0);
  expect(took).toEqual([]);
  psql(`DELETE FROM settings WHERE family_id = '${famId}' AND key = 'widget_visibility'`);
  await page.context().close();
});

test("leaving the editor with unsaved changes asks: stay, discard or save", async ({ browser }) => {
  test.setTimeout(150_000);
  const page = await openHomeEditor(browser, layoutId);
  const dialog = page.getByTestId("leave-dialog");
  const toHome = page.getByRole("link", { name: "Home", exact: true });
  const saved = () => (JSON.parse(psql(`SELECT home::text FROM layouts WHERE id = '${layoutId}'`)) as { id: string }[]).map((i) => i.id);
  await change(page);

  await toHome.click();
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("leave-stay").click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/settings/layouts/${layoutId}$`));
  await expect(page.getByTestId("layout-editor")).toHaveAttribute("data-dirty", "true");

  await toHome.click();
  await dialog.getByTestId("leave-discard").click();
  await expect(page).toHaveURL(`${BASE}/`, { timeout: 30_000 });
  expect(saved()).toContain("weather");

  // Discarded for good: the editor comes back clean. Reached by a link, so Back has somewhere to go.
  await page.goto("/settings/layouts", { waitUntil: "domcontentloaded" });
  await page.locator(`[data-layout-id="${layoutId}"]`).getByTestId("layout-edit").click();
  await expect(page.getByTestId("editor-canvas")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("layout-editor")).toHaveAttribute("data-dirty", "false");
  await page.getByTestId("editor-surface-home").click();
  await change(page);

  await page.evaluate(() => window.history.back());
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/settings/layouts/${layoutId}$`));
  await dialog.getByTestId("leave-save").click();
  await expect(page).toHaveURL(/\/settings\/layouts$/, { timeout: 30_000 });
  await expect(page.getByTestId("layouts-list")).toBeVisible();
  expect(saved()).not.toContain("weather");
  await page.context().close();
});

test("the line for today is as tall while it loads and on an empty day as with appointments", async ({ browser }) => {
  psql(`UPDATE devices SET is_kiosk = false, layout_id = NULL WHERE id = '${deviceId}'`);
  // The strip stands there while the day card is switched off (Settings -> Widgets).
  psql(`INSERT INTO settings (family_id, key, value) VALUES ('${famId}', 'day_card', '{"show": false}') ON CONFLICT (family_id, key) DO UPDATE SET value = EXCLUDED.value`);
  const heights: Record<string, number> = {};
  for (const day of ["full", "empty"]) {
    const page = await open(browser, "about:blank", { width: 1080, height: 1920 });
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    let hits = 0;
    await page.route("**/rest/v1/events?**", async (route) => {
      hits++;
      await held;
      await (day === "empty" ? route.fulfill({ json: [] }) : route.continue());
    });
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    const strip = page.getByTestId("today-strip");
    await expect(strip).toContainText("Loading", { timeout: 60_000 });
    heights[`${day}, loading`] = (await strip.boundingBox())!.height;
    release();
    if (day === "full") await expect(strip).toContainText("Running", { timeout: 30_000 });
    else await expect(strip).not.toContainText("Loading", { timeout: 30_000 });
    heights[day] = (await strip.boundingBox())!.height;
    expect(hits).toBeGreaterThan(0);
    await page.context().close();
  }
  expect(heights).toEqual({ "full, loading": 56, full: 56, "empty, loading": 56, empty: 56 });
});
