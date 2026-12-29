import { test, expect, type Locator, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * Small controls on screens a family touches, measured with a finger: on the
 * household's wall panel (1080×1920 portrait, touch) and on a phone (390×844),
 * every control here answers a tap anywhere in a 44 px square around its
 * centre, and the controls that used to wait for a hover are visible.
 *
 * The hit area comes from `hit-44` (tailwind.config.ts): an invisible ::after
 * at least 44 px square, so the control keeps its drawn size and the layout
 * does not move. The probe is the browser's own hit test, elementFromPoint,
 * at the four corners of that square (1 px inside, so two areas that touch
 * do not argue over a shared edge): each corner must land on the control.
 * Before, the 24–28 px buttons answered at none of the corners.
 *
 * The climate and media-player cards carry the same class but need a Home
 * Assistant to draw; hit-44 is checked here on the controls a stack can draw
 * without one. In a family of its own, `claude-touch`, removed afterwards.
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");

const ID = (n: string) => `c1a0de00-0710-4000-8000-00000000${n}`;
const FAMILY = ID("f001");
const JOIN_CODE = "CLAUDETOUCH";
const DEVICE = "claude-touch";
const HOLIDAY = "claude-Herbstferien";
const BIRTHDAY = "claude-Oma";
const HINT = "claude-touch hint";
/** The day the pages show: current_date is UTC's, which is yesterday between midnight in Berlin and midnight UTC. */
const TODAY = `public.family_today('${FAMILY}')`;

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8" },
  ).trim();
}

function purge() {
  psql(`SELECT set_config('kinboard.hard_delete', 'on', false);
    DELETE FROM devices WHERE family_id = '${FAMILY}' OR hardware_id LIKE '%${DEVICE}%';
    DELETE FROM families WHERE id = '${FAMILY}';`);
}

test.beforeAll(() => {
  purge();
  psql(`INSERT INTO families (id, name, join_code, setup_completed) VALUES ('${FAMILY}', 'claude-touch', '${JOIN_CODE}', true);
    INSERT INTO settings (family_id, key, value) VALUES ('${FAMILY}', 'festivals', '{"enabled": false, "chosen": null}'::jsonb);
    INSERT INTO settings (family_id, key, value) VALUES ('${FAMILY}', 'widget_visibility', '{"notes": true}'::jsonb);
    INSERT INTO school_holidays (family_id, name, starts_on, ends_on) VALUES ('${FAMILY}', '${HOLIDAY}', ${TODAY} + 30, ${TODAY} + 40);
    INSERT INTO attention_items (family_id, rule_id, item_key, title, detail, evidence)
      VALUES ('${FAMILY}', 'claude-touch', 'claude-touch', '${HINT}', 'claude-touch detail', '{"why": "claude-touch"}');
    INSERT INTO notes (family_id, content) VALUES ('${FAMILY}', 'claude-touch note');
    INSERT INTO birthdays (family_id, name, date) VALUES ('${FAMILY}', '${BIRTHDAY}', ${TODAY} + 3 - interval '70 years');
    WITH plan AS (
      INSERT INTO meal_plans (family_id, week_start) VALUES ('${FAMILY}', date_trunc('week', ${TODAY})::date) RETURNING id
    )
    INSERT INTO meal_plan_entries (meal_plan_id, date, meal_type, note) SELECT id, ${TODAY}, 'dinner', 'claude-touch soup' FROM plan;`);
});

test.afterAll(() => purge());

/** The corners of a 44 px square around the control's centre, 1 px inside, that do not land on the control. */
async function missedCorners(control: Locator): Promise<string[]> {
  return control.evaluate((el) => {
    // Mid-screen, clear of the fixed bars at the top and bottom.
    el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const out: string[] = [];
    for (const [dx, dy] of [[-21, -21], [21, -21], [-21, 21], [21, 21]]) {
      const hit = document.elementFromPoint(cx + dx, cy + dy);
      if (!hit || !(hit === el || el.contains(hit))) {
        out.push(`(${dx},${dy}) → ${hit ? `${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 40)}` : "nothing"}`);
      }
    }
    return out;
  });
}

async function opacityOf(control: Locator): Promise<number> {
  return control.evaluate((el) => {
    let o = 1;
    for (let n: Element | null = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
    return o;
  });
}

async function open(page: Page, path: string, ready: Locator) {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await expect(ready).toBeVisible({ timeout: 120_000 });
  // The app replaces the URL once after a load; let it, before measuring.
  await page.waitForTimeout(2_500);
}

for (const screen of [
  { name: "wall panel", viewport: { width: 1080, height: 1920 }, isMobile: false },
  { name: "phone", viewport: { width: 390, height: 844 }, isMobile: true },
]) {
  test.describe(`a finger on the ${screen.name} (${screen.viewport.width}×${screen.viewport.height})`, () => {
    // WebKit has no isMobile; touch is what matters here.
    test.use({ serviceWorkers: "block", viewport: screen.viewport, hasTouch: true, locale: "en-US" });

    test.beforeEach(async ({ page }) => {
      await establishSession(page, JOIN_CODE, DEVICE);
    });

    test("the device does not claim to hover", async ({ page }) => {
      await page.goto("/join", { waitUntil: "domcontentloaded" });
      expect(await page.evaluate(() => matchMedia("(hover: hover) and (pointer: fine)").matches)).toBe(false);
    });

    test("school holiday edit and delete answer a finger", async ({ page }) => {
      const edit = page.getByRole("button", { name: `Edit ${HOLIDAY}` });
      await open(page, "/settings/holidays", edit);
      expect(await missedCorners(edit)).toEqual([]);
      const remove = page.getByRole("button", { name: `Delete ${HOLIDAY}` });
      expect(await missedCorners(remove)).toEqual([]);
      await remove.tap();
      const confirmation = page.getByRole("alertdialog");
      await expect(confirmation).toContainText(HOLIDAY);
      await confirmation.getByRole("button", { name: "Cancel" }).tap();
      await expect(confirmation).not.toBeVisible();
      await expect(edit).toBeVisible();
    });

    test("a meal answers a finger: the card itself opens it", async ({ page }) => {
      // On touch the card is the target (it opens the meal's sheet); the
      // hover-only options menu is not rendered for a finger at all.
      const card = page.locator("[data-meal-open]").filter({ hasText: "claude-touch soup" }).first();
      await open(page, "/meals", card);
      expect(await opacityOf(card)).toBeGreaterThanOrEqual(0.5);
      expect(await missedCorners(card)).toEqual([]);
      await expect(page.getByRole("button", { name: "Meal options" })).toHaveCount(0);
    });

    test("notes and birthdays show their actions without a hover", async ({ page }) => {
      const card = page.getByTestId("note-card").filter({ hasText: "claude-touch note" });
      await open(page, "/notes", card);
      await card.tap();
      // The note sheet holds both actions, including on touch-only devices.
      const sheet = page.getByTestId("note-sheet");
      const pin = sheet.getByRole("switch", { name: "Pin to the wall" });
      const remove = sheet.getByRole("button", { name: "Delete note" });
      await expect(pin).toBeVisible();
      for (const action of [pin, remove]) {
        await expect.poll(() => opacityOf(action)).toBeGreaterThanOrEqual(0.5);
        await expect.poll(() => missedCorners(action)).toEqual([]);
      }
      await pin.tap();
      await expect(pin).toBeChecked();
      await pin.tap();
      await expect(pin).not.toBeChecked();
      await remove.tap();
      await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).tap();
      await expect(sheet).toBeVisible();

      // A birthday is one row that opens its sheet; it has no edit button of its own.
      const row = page.getByRole("button", { name: new RegExp(BIRTHDAY) }).first();
      await open(page, "/birthdays", row);
      expect(await opacityOf(row)).toBeGreaterThanOrEqual(0.5);
      expect(await missedCorners(row)).toEqual([]);
    });

    test("every button of a hint on Home answers a finger", async ({ page }) => {
      const hint = page.getByText(HINT, { exact: true }).locator("xpath=ancestor::div[contains(@class, 'flex-col')][1]");
      await open(page, "/", hint);
      const button = (name: string) => hint.getByRole("button", { name, exact: true });
      for (const name of ["OK", "Later", "Why?", "Dismiss"]) expect(await missedCorners(button(name)), name).toEqual([]);
      await button("Why?").tap();
      const off = hint.getByRole("button", { name: "Stop showing this hint" });
      await expect(off).toBeVisible();
      expect(await missedCorners(off)).toEqual([]);
    });

    test("the Home notes card's buttons answer a finger", async ({ page }) => {
      const add = page.getByRole("button", { name: "Create new note" });
      await open(page, "/", add);
      expect(await missedCorners(add)).toEqual([]);
      expect(await missedCorners(page.getByRole("link", { name: "View all notes" }))).toEqual([]);
      const del = page.getByRole("button", { name: "Delete note" }).first();
      expect(await opacityOf(del)).toBeGreaterThanOrEqual(0.5);
      expect(await missedCorners(del)).toEqual([]);
      await add.click();
      const sheet = page.getByTestId("note-sheet");
      const box = sheet.getByRole("textbox", { name: "Note", exact: true });
      await expect(box).toBeVisible();
      const save = sheet.getByTestId("note-sheet-save");
      await expect(save).toBeDisabled();
      await box.fill("claude-touch");
      await expect(save).toBeEnabled();
      for (const action of [sheet.getByRole("button", { name: "Cancel", exact: true }), save]) {
        await expect.poll(() => missedCorners(action)).toEqual([]);
      }
    });
  });
}
