import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { establishSession } from "./session";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { dbContainer } from "./whole-database";

/**
 * The edges of the pages, measured in a browser: every family page starts at
 * the same height from a tablet up, Home has no strip of another colour along
 * its bottom, the way back to Home is on every page, Sudoku's number pad is
 * above the navigation on a tablet or laptop on its side, and the small links
 * and buttons in two settings pages have a name, a state and a size to tap.
 *
 * Needs FAMILY_CODE and a running stack. EDGE_SHOTS=<dir> keeps screenshots.
 */
const FAMILY_CODE = process.env.FAMILY_CODE ?? "";
test.skip(!FAMILY_CODE, "needs FAMILY_CODE and a running stack");
test.use({ serviceWorkers: "block", locale: "en-US" });
test.describe.configure({ mode: "default" });

const PREFIX = "e2e-page-edges-";
const SHOTS = process.env.EDGE_SHOTS;
let family: OwnFamily;

test.beforeAll(() => {
  family = createOwnFamily(PREFIX);
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q"], {
    input: `INSERT INTO settings (family_id, key, value) VALUES
      ('${family.id}', 'festivals', '{"enabled": false, "chosen": null}'),
      ('${family.id}', 'enabled_plugins', '{"games": true, "videos": true, "photos": true, "pocket-money": true, "notes": true}');`,
  });
});
test.afterAll(() => {
  if (family) deleteOwnFamilies(PREFIX);
});

async function open(page: Page, route: string) {
  await page.addInitScript(() => localStorage.setItem("tiedenwerk_motion", "off"));
  await establishSession(page, family.joinCode, "claude-page-edges");
  // Off the app first: the page before this one may still navigate on its own
  // (WebKit does so late), which would interrupt the goto.
  await page.goto("about:blank");
  await page.goto(route, { waitUntil: "domcontentloaded" });
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(1_000);
  await page.screenshot({ path: join(SHOTS, `${test.info().project.name}-${name}.png`) });
}

const SCREENS = [
  { name: "tablet", width: 1180, height: 820 },
  { name: "wall", width: 1080, height: 1920 },
];

for (const route of ["/news", "/birthdays", "/calendar", "/todos", "/shopping", "/notes", "/meals", "/schedule", "/recipes", "/pocket-money", "/rewards", "/games", "/videos"]) {
  test(`${route} starts 32 px down on a tablet and on a wall screen`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: SCREENS[0].width, height: SCREENS[0].height });
    await open(page, route);
    const title = page.locator("main h1").first();
    await expect(title).toBeVisible({ timeout: 90_000 });
    // The whole header's top: where the title sits inside it depends on its buttons.
    const header = title.locator("xpath=ancestor::div[contains(@class,'justify-between')][1]");
    for (const { name, width, height } of SCREENS) {
      await page.setViewportSize({ width, height });
      // No box for a moment while the loading state's header gives way to the page's.
      await expect.poll(async () => Math.round((await header.boundingBox())?.y ?? NaN), { message: name }).toBe(32);
      await shot(page, `${name}${route.replace("/", "-")}`);
    }
  });
}

test("Home has no strip of another colour along its bottom", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "/");
  await expect(page.locator(".home-column")).toBeVisible({ timeout: 90_000 });
  await shot(page, "home-desktop");
  const strip = await page.locator("main#main-content").evaluate((el) => getComputedStyle(el, "::after").content);
  expect(strip).toBe("none");
  // The built-in Home keeps its height for the widgets.
  expect(await page.locator(".home-column").evaluate((el) => getComputedStyle(el).paddingTop)).toBe("0px");
});

for (const route of ["/photos", "/pocket-money", "/games", "/videos"]) {
  test(`${route} has the way back to Home`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, route);
    await expect(page.locator('main a[href="/"][aria-label="Back"]')).toBeVisible({ timeout: 90_000 });
    await shot(page, `back${route.replace("/", "-")}`);
  });
}

for (const [width, height] of [[1366, 768], [1180, 820], [1024, 768], [1280, 640]]) {
  test(`sudoku at ${width}x${height}: the board and the number pad are above the navigation`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await open(page, "/games/sudoku");
    await expect(page.locator("#board .cell")).toHaveCount(81, { timeout: 90_000 });
    await shot(page, `sudoku-${width}x${height}`);
    const nav = (await page.locator("nav").filter({ visible: true }).last().boundingBox())!.y;
    for (const part of ["#board", "#pad"]) {
      const box = (await page.locator(part).boundingBox())!;
      expect(box.y + box.height, `${part} ends above the navigation at ${nav}`).toBeLessThanOrEqual(nav);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
  });
}

test("sudoku on a phone keeps the pad under the board", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/games/sudoku");
  await expect(page.locator("#board .cell")).toHaveCount(81, { timeout: 90_000 });
  await shot(page, "sudoku-phone");
  const board = (await page.locator("#board").boundingBox())!;
  expect((await page.locator("#pad").boundingBox())!.y).toBeGreaterThan(board.y + board.height);
});

test("news sources: each website link is named and 44 px", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/settings/news");
  const links = page.locator('main a[target="_blank"]');
  await expect(links.first()).toBeVisible({ timeout: 90_000 });
  await links.first().scrollIntoViewIfNeeded();
  await shot(page, "news-sources");
  const found = await links.evaluateAll((all) =>
    all.map((a) => ({ name: a.getAttribute("aria-label") ?? "", w: a.getBoundingClientRect().width, h: a.getBoundingClientRect().height })),
  );
  for (const { name, w, h } of found) {
    expect(name).toMatch(/^.+: open website$/);
    expect(Math.min(w, h), name).toBeGreaterThanOrEqual(44);
  }
  expect(new Set(found.map((f) => f.name)).size).toBe(found.length);
});

test("room editor: the chosen icon says that it is chosen", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, "/settings/homeassistant/rooms");
  await page.getByRole("button", { name: "Create first room" }).click({ timeout: 90_000 });
  const icons = page.getByRole("dialog").getByRole("group", { name: "Icon" });
  await expect(icons.getByRole("button", { pressed: true })).toHaveAccessibleName("House");
  await icons.getByRole("button", { name: "Kitchen" }).click();
  await expect(icons.getByRole("button", { pressed: true })).toHaveAccessibleName("Kitchen");
  await shot(page, "room-editor");
});

test("minesweeper by keyboard, with a ring to see where you are", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1180, height: 820 });
  await open(page, "/games/minesweeper");
  const cell = (row: number, column: number) => page.getByRole("button", { name: new RegExp(`^Row ${row}, column ${column}:`) });
  await expect(cell(9, 9)).toBeVisible({ timeout: 90_000 });
  await cell(1, 1).focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(cell(2, 2)).toHaveAccessibleName("Row 2, column 2: empty");
  await expect(cell(2, 2)).toBeFocused();
  expect(await cell(2, 2).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
  await shot(page, "minesweeper");
  // A mouse click is one move, not two.
  await page.locator("#flagMode").click();
  const covered = page.getByRole("button", { name: /: covered$/ }).last();
  const at = (await covered.getAttribute("aria-label"))!.replace("covered", "");
  await covered.click();
  await expect(page.getByRole("button", { name: `${at}flag` })).toBeVisible();
});
