import { expect, test, type Locator, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * Dragging a planned meal to another slot moves it there: the card's grip
 * starts a dnd-kit drag (a pointer sensor that activates after 8px), the slot
 * under the pointer takes the drop, the reschedule mutation writes the new
 * day and meal, and the meal is still there after a reload.
 *
 * The press lands on the grip's centre, where anyone would press it. Until
 * the grip moved to the card's left edge it sat under the "Meal options"
 * button, inside that button's 44px hit area, and a press on its centre
 * opened the menu instead: only its bottom pixel started a drag.
 *
 * The week grid (desktop, webkit at 1920×1080) is driven with a mouse. The
 * phone's list view (390×844) is driven with a finger in Chromium (touch
 * events through the DevTools protocol, the mobile project) and with a mouse
 * in WebKit, which cannot move a touch.
 */
const FAMILY_CODE = process.env.FAMILY_CODE ?? "";
test.skip(!FAMILY_CODE, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial" });
// A cold dev server (a test slot on another host) takes most of a minute for the first page.
test.setTimeout(120_000);
// On a fresh dev server, with the PWA service worker installing, the move's
// PATCH was once sent and never answered. The worker does not handle
// /rest/v1 requests (sw.js returns before respondWith), so this keeps the
// worker's install out of the measurement rather than working round it.
test.use({ serviceWorkers: "block", locale: "en-US" });

// Wednesday 2 December 2026, midday: a week of Sunday 29 November to Saturday 5 December.
const NOW = "2026-12-02T12:00:00Z";
const NOTE = "Drag me";

const psql = (sql: string): string =>
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", sql], {
    encoding: "utf8",
  }).trim();

let family: OwnFamily | null = null;
let prefix = "";

const where = () => psql(`SELECT date || ' ' || meal_type FROM meal_plan_entries WHERE note = '${NOTE}' AND meal_plan_id IN (SELECT id FROM meal_plans WHERE family_id = '${family!.id}')`);

test.beforeAll(async ({}, testInfo) => {
  prefix = `e2e-meal-drag-live-${testInfo.project.name}-`;
  family = createOwnFamily(prefix);
  const plan = psql(`INSERT INTO meal_plans (family_id, week_start) VALUES ('${family.id}', '2026-11-29') RETURNING id`).split("\n")[0];
  psql(`INSERT INTO meal_plan_entries (meal_plan_id, date, meal_type, note) VALUES ('${plan}', '2026-12-01', 'lunch', '${NOTE}')`);
});

test.beforeEach(() => {
  // Each test starts from Tuesday's lunch.
  psql(`UPDATE meal_plan_entries SET date = '2026-12-01', meal_type = 'lunch' WHERE note = '${NOTE}' AND meal_plan_id IN (SELECT id FROM meal_plans WHERE family_id = '${family!.id}')`);
});

test.afterAll(() => {
  if (prefix) deleteOwnFamilies(prefix);
});

async function selectGrid(page: Page) {
  await expect(page.locator('[data-meal-view="list"]')).toBeVisible();
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Grid view" }).click();
  await expect(page.locator('[role="menu"]')).toHaveCount(0);
  await expect(page.locator('[data-meal-view="grid"]')).toBeVisible();
}

async function openPlanner(page: Page, width: number, height: number): Promise<Locator> {
  await page.setViewportSize({ width, height });
  await page.clock.setFixedTime(new Date(NOW));
  await establishSession(page, family!.joinCode, "e2e meal drag");
  await page.goto("/meals", { waitUntil: "domcontentloaded" });
  const note = page.getByText(NOTE, { exact: true });
  await expect(note).toBeVisible({ timeout: 60_000 });
  // The app replaces its own URL once after a load; let that pass first.
  await page.waitForTimeout(2500);
  if (width >= 768) await selectGrid(page);
  return note;
}

/** The grip's centre, and that a press there reaches the grip and nothing on top of it. */
async function gripCentre(page: Page, note: Locator) {
  const card = note.locator("xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' group ')][1]");
  await card.hover();
  const grip = card.locator(".cursor-grab");
  const box = await grip.boundingBox();
  if (!box) throw new Error("no grip");
  const inList = await grip.evaluate((el) => !!el.closest('[data-meal-view="list"]'));
  expect(box.width).toBeGreaterThanOrEqual(inList ? 44 : 24);
  expect(box.height).toBeGreaterThanOrEqual(44);
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const top = await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    return el?.closest(".cursor-grab") ? "the grip" : `${el?.tagName.toLowerCase()} ${el?.getAttribute("aria-label") ?? ""}`.trim();
  }, centre);
  expect(top, "a press on the grip's centre lands on the grip").toBe("the grip");
  return centre;
}

/** Writes PATCHes of meal_plan_entries into `moves`. */
function watchMoves(page: Page): string[] {
  const moves: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/rest/v1/meal_plan_entries") && request.method() === "PATCH") {
      moves.push(request.postData() ?? "");
    }
  });
  return moves;
}

/** A drag has begun once the card in place is dimmed. */
const dragging = (page: Page) => page.locator("div.group.opacity-50");

test("the week grid: a meal dragged by its grip moves to that slot, and stays", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "the week grid is the desktop view");
  const note = await openPlanner(page, 1920, 1080);
  const moves = watchMoves(page);

  const start = await gripCentre(page, note);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 12, { steps: 4 });
  await expect(dragging(page).first(), "pressing the grip and moving 12px starts a drag").toBeVisible();

  const column = await page.getByText("Thu, Dec 3", { exact: true }).boundingBox();
  const row = await page.getByText("Dinner", { exact: true }).first().boundingBox();
  if (!column || !row) throw new Error("no Thursday dinner cell");
  await page.mouse.move(column.x + column.width / 2, row.y + row.height / 2, { steps: 15 });
  await page.mouse.up();

  await expect.poll(() => moves.length, "a single request moves the meal").toBe(1);
  await expect.poll(where, { timeout: 30_000 }).toBe("2026-12-03 dinner");

  // After a reload it is drawn in Thursday's dinner slot.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(note).toBeVisible({ timeout: 30_000 });
  await selectGrid(page);
  await expect(page.locator('[data-meal-slot="2026-12-03_dinner"]')).toContainText(NOTE);
  const drawn = await note.boundingBox();
  const thursday = await page.getByText("Thu, Dec 3", { exact: true }).boundingBox();
  const dinner = await page.getByText("Dinner", { exact: true }).first().boundingBox();
  const snack = await page.getByText("Snack", { exact: true }).first().boundingBox();
  expect(drawn && thursday && dinner && snack).toBeTruthy();
  const cx = drawn!.x + drawn!.width / 2;
  const cy = drawn!.y + drawn!.height / 2;
  expect(Math.abs(cx - (thursday!.x + thursday!.width / 2)), "in Thursday's column").toBeLessThan(80);
  expect(cy, "below the dinner label's top").toBeGreaterThan(dinner!.y - 60);
  expect(cy, "above the snack row").toBeLessThan(snack!.y);
});

test("the week grid: a meal dropped onto a meal already in a slot joins that slot", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "the week grid is the desktop view");
  // Dropped on Thursday's Linsensuppe, Butterbrot joins it. Only the slots
  // are droppable: were the cards too, the target would be a meal, not a slot,
  // and the dropped one would stay put.
  const OCCUPANT = "Already there";
  psql(`INSERT INTO meal_plan_entries (meal_plan_id, date, meal_type, note)
    SELECT id, '2026-12-03', 'lunch', '${OCCUPANT}' FROM meal_plans WHERE family_id = '${family!.id}' AND week_start = '2026-11-29'`);
  try {
    const note = await openPlanner(page, 1920, 1080);
    const start = await gripCentre(page, note);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    const picked = { x: start.x + 12, y: start.y + 12 };
    await page.mouse.move(picked.x, picked.y, { steps: 4 });
    await expect(dragging(page).first()).toBeVisible();

    const occupant = await page.getByText(OCCUPANT, { exact: true }).boundingBox();
    if (!occupant) throw new Error("no target card");
    await page.mouse.move(occupant.x + occupant.width / 2, occupant.y + occupant.height / 2, { steps: 15 });
    await page.mouse.up();

    await expect.poll(where, { timeout: 30_000 }).toBe("2026-12-03 lunch");
  } finally {
    psql(`BEGIN; SET LOCAL kinboard.hard_delete = 'on'; DELETE FROM meal_plan_entries WHERE note = '${OCCUPANT}' AND meal_plan_id IN (SELECT id FROM meal_plans WHERE family_id = '${family!.id}'); COMMIT;`);
  }
});

test("Escape and dropping outside the week leave the plan alone", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "mouse and keyboard");
  const note = await openPlanner(page, 1920, 1080);
  const moves = watchMoves(page);
  const grip = page.locator("[data-meal-view] [data-meal-card] .cursor-grab");
  await grip.focus();
  await expect(grip).toBeFocused();
  await page.keyboard.press("Space");
  await expect(dragging(page).first()).toBeVisible();
  // The keyboard sensor starts listening in the task after the Space press.
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await page.keyboard.press("Escape");
  await expect(dragging(page)).toHaveCount(0);

  const start = await gripCentre(page, note);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x - 20, start.y - 20, { steps: 3 });
  await expect(dragging(page).first()).toBeVisible();
  await page.mouse.move(150, 100, { steps: 12 });
  await page.mouse.up();
  await expect(dragging(page)).toHaveCount(0);
  expect(where()).toBe("2026-12-01 lunch");
  expect(moves).toEqual([]);
});

test.describe("the phone's list view", () => {
  test.use({ hasTouch: true });

  test("a meal dragged by its grip moves to the next day, and stays", async ({ page, browserName }, testInfo) => {
    test.skip(testInfo.project.name === "desktop", "the phone is the mobile project (and webkit)");
    // Sunday's lunch: while a drag is on every day opens its four meals as
    // drop targets, and Monday's stay on the phone's screen.
    psql(`UPDATE meal_plan_entries SET date = '2026-11-29' WHERE note = '${NOTE}' AND meal_plan_id IN (SELECT id FROM meal_plans WHERE family_id = '${family!.id}')`);
    const note = await openPlanner(page, 390, 844);
    const moves = watchMoves(page);
    const start = await gripCentre(page, note);

    // A finger in Chromium; WebKit's automation cannot move a touch, so a mouse there.
    const cdp = browserName === "chromium" ? await page.context().newCDPSession(page) : null;
    const press = async (x: number, y: number) => {
      if (cdp) await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      else { await page.mouse.move(x, y); await page.mouse.down(); }
    };
    const move = async (from: { x: number; y: number }, to: { x: number; y: number }, steps: number) => {
      for (let i = 1; i <= steps; i++) {
        const x = from.x + ((to.x - from.x) * i) / steps;
        const y = from.y + ((to.y - from.y) * i) / steps;
        if (cdp) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
        else await page.mouse.move(x, y);
        await page.waitForTimeout(16);
      }
    };
    const release = async () => {
      if (cdp) await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      else await page.mouse.up();
    };

    await press(start.x, start.y);
    const picked = { x: start.x + 4, y: start.y + 14 };
    await move(start, picked, 4);
    await expect(dragging(page).first(), "pressing the grip and moving 14px starts a drag").toBeVisible();

    // The slot under the finger is the target, independent of the grip's
    // distance from the card's centre.
    const monday = page.locator("h3", { hasText: "Mon, Nov 30" }).locator("xpath=../..");
    const breakfast = await monday.getByText("Breakfast", { exact: true }).locator("xpath=..").boundingBox();
    if (!breakfast) throw new Error("no Monday breakfast");
    const goal = { x: breakfast.x + breakfast.width / 2, y: breakfast.y + breakfast.height / 2 };
    await move(picked, goal, 15);
    await release();

    await expect.poll(() => moves.length, "a single request moves the meal").toBe(1);
    await expect.poll(where, { timeout: 30_000 }).toBe("2026-11-30 breakfast");

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(note).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-meal-slot="2026-11-30_breakfast"]')).toContainText(NOTE);
    const mondayAfter = page.locator("h3", { hasText: "Mon, Nov 30" }).locator("xpath=../..");
    await expect(mondayAfter.getByText(NOTE, { exact: true }), "drawn under Monday").toBeVisible();
  });
});
