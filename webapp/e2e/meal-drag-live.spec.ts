import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * Dragging a planned meal to another slot of the week grid moves it there:
 * the grid's grip starts a dnd-kit drag (a pointer sensor that activates after
 * 8px), the slot under the pointer takes the drop, the reschedule mutation
 * writes the new day and meal, and the meal is still there after a reload.
 *
 * The grid is the desktop view, so this runs in desktop and webkit at
 * 1920×1080. The phone's list view has the same drag (ListMealGroup drop
 * targets, same handler) but is not driven here.
 */
const FAMILY_CODE = process.env.FAMILY_CODE ?? "";
test.skip(!FAMILY_CODE, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial" });
// With the PWA service worker installing on a cold dev server, the move's PATCH
// was sent and never answered (twice of two); blocked, it answers at once.
test.use({ serviceWorkers: "block" });

// Wednesday 2 December 2026, midday: a week of Sunday 29 November to Saturday 5 December.
const NOW = "2026-12-02T12:00:00Z";
const NOTE = "Drag me to Thursday";

const psql = (sql: string): string =>
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", sql], {
    encoding: "utf8",
  }).trim();

let family: OwnFamily | null = null;
let prefix = "";

test.beforeAll(async ({}, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "the week grid is the desktop view");
  prefix = `e2e-meal-drag-live-${testInfo.project.name}-`;
  family = createOwnFamily(prefix);
  const plan = psql(`INSERT INTO meal_plans (family_id, week_start) VALUES ('${family.id}', '2026-11-29') RETURNING id`).split("\n")[0];
  psql(`INSERT INTO meal_plan_entries (meal_plan_id, date, meal_type, note) VALUES ('${plan}', '2026-12-01', 'lunch', '${NOTE}')`);
});

test.afterAll(() => {
  if (prefix) deleteOwnFamilies(prefix);
});

/** The centre of the grid cell for a day column and a meal row. */
async function cell(page: Page, day: string, meal: string) {
  const column = await page.getByText(day, { exact: true }).boundingBox();
  const row = await page.getByText(meal, { exact: true }).first().boundingBox();
  if (!column || !row) throw new Error(`no cell for ${day} ${meal}`);
  return { x: column.x + column.width / 2, y: row.y + row.height / 2 };
}

test("dragging a meal to another slot moves it there, and it stays", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.clock.setFixedTime(new Date(NOW));
  await establishSession(page, family!.joinCode, "e2e meal drag");
  await page.goto("/meals", { waitUntil: "domcontentloaded" });

  const note = page.getByText(NOTE, { exact: true });
  await expect(note).toBeVisible({ timeout: 30_000 });
  // The app replaces its own URL once after a load; let that pass first.
  await page.waitForTimeout(2500);

  const moves: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/rest/v1/meal_plan_entries") && request.method() === "PATCH") {
      moves.push(request.postData() ?? "");
    }
  });

  // The grip is revealed on hover; dnd-kit wants a press, a move past its 8px
  // activation distance, and moves in steps so the slots see the pointer.
  const card = note.locator("xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' group ')][1]");
  const dragging = page.locator("div.group.opacity-50");

  /** Press the grip and move past the activation distance; true once the drag has begun. */
  async function pickUp(): Promise<boolean> {
    await card.hover();
    const grip = await card.locator(".cursor-grab").boundingBox();
    if (!grip) throw new Error("no grip");
    // Press where the grip itself is the top element. The "Meal options"
    // button above it covers all but its bottom edge (seen 2026-12-05); a
    // press there opens the menu instead of starting a drag.
    const start = await page.evaluate((g) => {
      for (let dy = g.height - 0.5; dy > 0; dy -= 1) {
        for (let dx = 1; dx < g.width; dx += 2) {
          const el = document.elementFromPoint(g.x + dx, g.y + dy);
          if (el?.closest(".cursor-grab")) return { x: g.x + dx, y: g.y + dy };
        }
      }
      return null;
    }, grip);
    if (!start) throw new Error("no part of the grip can be pressed");
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 12, start.y + 12, { steps: 4 });
    if (await dragging.first().isVisible().catch(() => false)) return true;
    await page.waitForTimeout(500);
    if (await dragging.count()) return true;
    await page.mouse.up();
    return false;
  }

  // A dev server may still be hydrating the page after the note shows: a press
  // then starts nothing. Try again a few times; on the CI build it starts at once.
  let pickedUp = false;
  for (let attempt = 0; attempt < 3 && !pickedUp; attempt++) {
    pickedUp = await pickUp();
    if (!pickedUp) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(2000);
    }
  }
  expect(pickedUp, "pressing the grip and moving 12px starts a drag").toBe(true);

  const target = await cell(page, "Thu, Dec 3", "Dinner");
  await page.mouse.move(target.x, target.y, { steps: 15 });
  await page.mouse.up();

  // A cold dev server can take a while to answer the first write.
  await expect.poll(() => psql(`SELECT date || ' ' || meal_type FROM meal_plan_entries WHERE note = '${NOTE}' AND meal_plan_id IN (SELECT id FROM meal_plans WHERE family_id = '${family!.id}')`), { timeout: 30_000 }).toBe("2026-12-03 dinner");
  expect(moves.length, "the reschedule mutation wrote the move").toBeGreaterThan(0);

  // After a reload it is drawn in Thursday's dinner slot.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(note).toBeVisible({ timeout: 30_000 });
  const drawn = await note.boundingBox();
  const column = await page.getByText("Thu, Dec 3", { exact: true }).boundingBox();
  const dinner = await page.getByText("Dinner", { exact: true }).first().boundingBox();
  const snack = await page.getByText("Snack", { exact: true }).first().boundingBox();
  expect(drawn && column && dinner && snack).toBeTruthy();
  const cx = drawn!.x + drawn!.width / 2;
  const cy = drawn!.y + drawn!.height / 2;
  expect(Math.abs(cx - (column!.x + column!.width / 2)), "in Thursday's column").toBeLessThan(80);
  expect(cy, "below the dinner label's top").toBeGreaterThan(dinner!.y - 60);
  expect(cy, "above the snack row").toBeLessThan(snack!.y);
});
