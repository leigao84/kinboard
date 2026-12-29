import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "child_process";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * Settings -> Calendars -> Calendar feed, in a browser with the feed's routes
 * stubbed (what they do is connection-pin-live.spec.ts): the link in use can
 * be shown again without replacing it, replacing it and switching the feed
 * off ask first, and a refusal for want of the PIN brings the PIN screen
 * back. Needs FAMILY_CODE.
 */
const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");
test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });
const DEVICE = "claude-calendar-feed-card";

test.afterAll(() => {
  if (!familyCode) return;
  execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c",
      `DELETE FROM devices WHERE hardware_id LIKE 'e2e-${DEVICE}%'`],
    { encoding: "utf8" },
  );
});

const link = (n: number) => `https://board.example/api/calendar/feed?family_id=f&token=token-${n}`;

/** The feed as the server has it; `calls` records every write. */
async function open(page: Page, state: { token: number; locked?: boolean; statusFails?: boolean }) {
  const calls: string[] = [];
  let pinSet = false;
  await page.route("**/api/pin?*", (r) => r.fulfill({ json: { set: pinSet } }));
  await page.route("**/api/calendar/feed/status*", (r) =>
    state.statusFails ? r.fulfill({ status: 500, json: {} }) : r.fulfill({ json: { enabled: state.token > 0 } }),
  );
  await page.route("**/api/calendar/feed", (r) => {
    const request = r.request();
    const show = request.method() === "POST" && request.postDataJSON().show === true;
    calls.push(request.method() === "DELETE" ? "off" : show ? "show" : "new");
    if (state.locked) {
      pinSet = true;
      return r.fulfill({ status: 403, json: { error: "pin_required" } });
    }
    if (request.method() === "DELETE") {
      state.token = 0;
      return r.fulfill({ json: { enabled: false } });
    }
    if (show && !state.token) return r.fulfill({ status: 404, json: { error: "no feed link" } });
    if (!show) state.token++;
    return r.fulfill({ json: { url: link(state.token) } });
  });
  await establishSession(page, familyCode!, DEVICE);
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "en", url: test.info().project.use.baseURL! }]);
  await page.goto("/settings#calendar-feed", { waitUntil: "domcontentloaded" });
  const card = page.locator('[data-setting="calendar-feed"]');
  await expect(card).toBeVisible({ timeout: 60_000 });
  return { card, calls };
}

test("the link in use is shown again, not replaced", async ({ page }, info) => {
  const { card, calls } = await open(page, { token: 1 });
  await expect(card.getByRole("button", { name: "Rotate link" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("feed-on.png") });
  await card.getByRole("button", { name: "Show link" }).click();
  await expect(card.getByRole("textbox")).toHaveValue(link(1));
  expect(calls).toEqual(["show"]);
  await expect(card.getByRole("button", { name: "Show link" })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("feed-link.png") });
});

test("replacing the link and switching the feed off ask first", async ({ page }) => {
  const { card, calls } = await open(page, { token: 1 });
  await card.getByRole("button", { name: "Rotate link" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("needs the new one");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(calls).toEqual([]);

  await card.getByRole("button", { name: "Rotate link" }).click();
  await dialog.getByRole("button", { name: "Rotate link" }).click();
  await expect(card.getByRole("textbox")).toHaveValue(link(2));
  expect(calls).toEqual(["new"]);

  await card.getByRole("button", { name: "Turn feed off" }).click();
  await dialog.getByRole("button", { name: "Turn feed off" }).click();
  await expect(card.getByRole("button", { name: "Create feed link" })).toBeVisible();
  await expect(card.getByRole("textbox")).toHaveCount(0);
  expect(calls).toEqual(["new", "off"]);
});

test("Create makes a link only where there is none", async ({ page }) => {
  // The status didn't load, so the card can't know there is a link already.
  const on = await open(page, { token: 1, statusFails: true });
  await on.card.getByRole("button", { name: "Create feed link" }).click();
  await expect(on.card.getByRole("textbox")).toHaveValue(link(1));
  expect(on.calls).toEqual(["show"]);
});

test("a refusal for want of the PIN brings the PIN screen back", async ({ page }) => {
  const { card, calls } = await open(page, { token: 1, locked: true });
  await card.getByRole("button", { name: "Show link" }).click();
  await expect(card).toBeHidden();
  await expect(page.locator('input[data-pin-digit]').first()).toBeVisible();
  expect(calls).toEqual(["show"]);
});

test("coming back from Google without the PIN does the same", async ({ page }) => {
  await open(page, { token: 0 });
  await page.goto("/settings/google?error=pin_required", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Enter the settings PIN again").first()).toBeVisible({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/settings\/google$/);
  await expect(page.getByText("Connection failed")).toHaveCount(0);
});

for (const stillUnlocked of [false, true]) {
  const state = stillUnlocked ? "still" : "no longer";
  test(`after Google was refused the PIN is asked once, with Settings ${state} open in the browser`, async ({ page }) => {
    await open(page, { token: 0 });
    let checks = 0;
    await page.route(/\/api\/pin(\?|$)/, (r) => {
      if (r.request().method() !== "POST") return r.fulfill({ json: { set: true } });
      checks++;
      return r.fulfill({ json: { valid: true } });
    });
    const cells = page.locator('input[data-pin-digit]');
    const enterPin = async () => {
      await expect(cells).toHaveCount(4, { timeout: 60_000 });
      for (const i of [0, 1, 2, 3]) await cells.nth(i).fill("1");
    };
    if (stillUnlocked) {
      await page.reload({ waitUntil: "domcontentloaded" });
      await enterPin();
      await expect(page.locator('[data-setting="calendar-feed"]')).toBeVisible();
      checks = 0;
    }

    await page.goto("/settings/google?error=pin_required", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Enter the settings PIN again").first()).toBeVisible({ timeout: 60_000 });
    await expect(page).toHaveURL(/\/settings\/google$/);
    await enterPin();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // Give a second prompt the time to come up.
    await page.waitForTimeout(1_500);
    await expect(cells).toHaveCount(0);
    expect(checks).toBe(1);
    await expect(page.getByText("Connection failed")).toHaveCount(0);
  });
}
