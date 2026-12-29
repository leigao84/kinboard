import { test, expect, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { establishSession } from "./session";
import { psql, psqlRow, sqlText } from "./helpers/assistant-connect";

/**
 * The Taschengeld page and Settings → Taschengeld in a browser (page audit
 * 2026-12-11), checked against what the database stored:
 *
 *   - a German comma: "5,50" is a 5,50 € request and "12,99" a 12,99 € goal
 *     (Chromium stored 550 € and 1.299 € before: the fields were number
 *     inputs, and Chromium drops the comma from those);
 *   - a double tap on "Das kannst du dir kaufen!" asks once, and the card
 *     says "Angefragt";
 *   - a child takes a request back with no PIN; a parent's "Ja" asks for the
 *     settings PIN, a wrong one decides nothing, the right one books it and
 *     unlocks nothing else; the route refuses a decision with no PIN;
 *   - a parent's booking with "Wofür?" lands in the history with its note
 *     and is undone from its toast; after the window the server refuses;
 *   - a cleared allowance field saves nothing, "7,50" saves 750, and a monthly
 *     allowance is saved with its day of the month;
 *   - a child whose creature grows with points sees their money under it,
 *     before the points and the rewards.
 *
 * A throwaway family `claude-pmr-*` with a PIN, removed afterwards. Needs
 * FAMILY_CODE (a running stack and server, PLAYWRIGHT_BASE_URL).
 */

const P = "claude-pmr-";
const PIN = "2468";

test.describe.configure({ mode: "serial" });
test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE and a running stack");
// Routes nothing, but the PWA service worker would answer from its cache between steps.
test.use({ serviceWorkers: "block", locale: "de-DE", timezoneId: "Europe/Berlin" });

let famId = "";
let code = "";
let kidId = "";
let accountId = "";
let goalId = "";

function purge(id: string) {
  if (!id) return;
  const accounts = `(SELECT id FROM pocket_money_accounts WHERE family_id = ${sqlText(id)})`;
  psql(`DELETE FROM pocket_money_withdrawal_requests WHERE account_id IN ${accounts}`);
  psql(`DELETE FROM pocket_money_transactions WHERE account_id IN ${accounts}`);
  psql(`DELETE FROM pocket_money_goals WHERE account_id IN ${accounts}`);
  psql(`DELETE FROM pocket_money_accounts WHERE family_id = ${sqlText(id)}`);
  psql(`DELETE FROM creatures WHERE family_id = ${sqlText(id)}`);
  psql(`DELETE FROM devices WHERE family_id = ${sqlText(id)}`);
  for (let i = 0; i < 2; i++) psql(`DELETE FROM people WHERE family_id = ${sqlText(id)}`);
  psql(`DELETE FROM integration_secrets WHERE family_id = ${sqlText(id)}`);
  psql(`DELETE FROM settings WHERE family_id = ${sqlText(id)}`);
  psql(`DELETE FROM families WHERE id = ${sqlText(id)}`);
}

const one = (sql: string) => psql(sql).trim();
const balance = () => one(`SELECT balance_cents FROM pocket_money_accounts WHERE id = ${sqlText(accountId)}`);
const requests = (where = "true") =>
  one(`SELECT coalesce(string_agg(amount_cents::text || ':' || status, ',' ORDER BY created_at), '') FROM pocket_money_withdrawal_requests WHERE account_id = ${sqlText(accountId)} AND ${where}`);

test.beforeAll(() => {
  for (const id of psql(`SELECT string_agg(id::text, ',') FROM families WHERE name LIKE '${P}%'`).split(",").filter(Boolean)) purge(id);
  code = `PM${randomBytes(4).toString("hex").toUpperCase()}`;
  famId = psqlRow(`INSERT INTO families (name, join_code, setup_completed) VALUES ('${P}family', '${code}', true) RETURNING id`);
  kidId = psqlRow(`INSERT INTO people (family_id, name, is_child) VALUES ('${famId}', 'Lena', true) RETURNING id`);
  accountId = psqlRow(`INSERT INTO pocket_money_accounts (family_id, person_id, currency, balance_cents, weekly_allowance_cents, allowance_day_of_week, allowance_interval_days) VALUES ('${famId}', '${kidId}', 'EUR', 1000, 500, 6, 7) RETURNING id`);
  goalId = psqlRow(`INSERT INTO pocket_money_goals (account_id, name, target_amount_cents, image_source, is_primary) VALUES ('${accountId}', 'Fahrradklingel', 450, 'url', true) RETURNING id`);
  psql(`INSERT INTO settings (family_id, key, value) VALUES ('${famId}', 'locale', '"de"'), ('${famId}', 'festivals', '{"enabled": false, "chosen": null}'::jsonb), ('${famId}', 'timezone', '"Europe/Berlin"')`);
  psql(`INSERT INTO integration_secrets (family_id, key, value) VALUES ('${famId}', 'settings_pin', '{"pin":"${PIN}"}')`);
});

test.afterAll(() => {
  purge(famId);
  expect(psql(`SELECT count(*) FROM families WHERE name LIKE '${P}%'`)).toBe("0");
});

async function open(page: Page, path: string, device: string) {
  await establishSession(page, code, `${P}${device}`);
  try {
    await page.goto(path, { waitUntil: "domcontentloaded" });
  } catch (err) {
    // WebKit: the app's own replace ~2 s after a load can interrupt a goto (CLAUDE.md).
    if (!/interrupted/.test(String(err))) throw err;
    await page.waitForTimeout(2_000);
    await page.goto(path, { waitUntil: "domcontentloaded" });
  }
}

/** The PIN digits: in the decision's dialog, or on Settings' own PIN screen (`inDialog` false). */
async function typePin(page: Page, pin: string, inDialog = true) {
  const digits = (inDialog ? page.getByRole("dialog") : page).locator('input[data-pin-digit]');
  await expect(digits.first()).toBeVisible({ timeout: 15_000 });
  for (let i = 0; i < pin.length; i++) await digits.nth(i).fill(pin[i]);
}

test("a German comma is read as a comma: 5,50 is 550 cents, 12,99 a 12,99 € goal", async ({ page }) => {
  test.setTimeout(240_000);
  await open(page, `/pocket-money?child=${kidId}`, "comma");
  await expect(page.getByTestId("pocket-money-page")).toHaveAttribute("data-child", kidId, { timeout: 90_000 });

  await page.getByTestId("spend").click();
  const amount = page.getByTestId("amount-input");
  await amount.click();
  // Typed key by key, as a person does: a fill() would set the value and skip what the engine does to keystrokes.
  await page.keyboard.type("5,50");
  await expect(amount).toHaveValue("5,50");
  await expect(page.getByTestId("amount-input-note")).toContainText("5,50");
  await page.getByTestId("amount-reason").fill("Kino");
  await page.getByTestId("amount-confirm").click();
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => requests("reason = 'Kino'"), { timeout: 30_000 }).toBe("550:pending");
  // It now shows in the list, with its amount.
  await expect(page.getByTestId("money-request-pending").filter({ hasText: "Kino" })).toContainText("5,50");

  // More than the balance: said, still sendable.
  await page.getByTestId("spend").click();
  await page.getByTestId("amount-input").click();
  await page.keyboard.type("12,00");
  await expect(page.getByTestId("amount-over-balance")).toBeVisible();
  await expect(page.getByTestId("amount-confirm")).toBeEnabled();
  await page.keyboard.press("Escape");

  // A goal of 12,99 €.
  await page.getByTestId("add-goal").click();
  await page.locator("#goal-name").fill("Buch");
  await page.getByTestId("goal-target").click();
  await page.keyboard.type("12,99");
  await page.getByTestId("goal-save").click();
  await expect.poll(() => one(`SELECT target_amount_cents FROM pocket_money_goals WHERE account_id = ${sqlText(accountId)} AND name = 'Buch'`), { timeout: 30_000 }).toBe("1299");

  // Take the Kino request back: no PIN, the row is gone.
  await page.getByTestId("money-request-pending").filter({ hasText: "Kino" }).getByTestId("money-request-withdraw").click();
  await expect.poll(() => requests("reason = 'Kino'"), { timeout: 30_000 }).toBe("");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(balance()).toBe("1000");
});

test("a double tap on the goal asks once; the card then says Angefragt", async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, `/pocket-money?child=${kidId}`, "double");
  const buy = page.locator(`[data-goal="${goalId}"]`).getByTestId("goal-ready-to-buy");
  await expect(buy).toBeVisible({ timeout: 90_000 });
  await buy.dblclick();
  await expect(page.locator(`[data-goal="${goalId}"]`).getByTestId("goal-requested")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_500);
  expect(requests(`related_goal_id = ${sqlText(goalId)}`)).toBe("450:pending");

  // The server refuses a second one from another screen, too.
  const again = await page.request.post(`/api/pocket-money/accounts/${accountId}/withdrawal-requests`, {
    data: { family_id: famId, amount_cents: 450, reason: "Fahrradklingel", related_goal_id: goalId },
  });
  expect(again.status()).toBe(409);
  expect((await again.json()).error).toBe("already_requested");
  // And whole cents only: 5.5 cents, 0 and a negative are refused.
  for (const amount_cents of [5.5, 0, -100, 1e9]) {
    const bad = await page.request.post(`/api/pocket-money/accounts/${accountId}/withdrawal-requests`, { data: { family_id: famId, amount_cents } });
    expect(bad.status(), String(amount_cents)).toBe(400);
  }
});

test("Ja asks for the PIN: no PIN and a wrong one decide nothing, the right one books it and opens nothing else", async ({ page }) => {
  test.setTimeout(240_000);
  await open(page, `/pocket-money?child=${kidId}`, "decide");
  const row = page.getByTestId("money-request-pending").filter({ hasText: "Fahrradklingel" });
  await expect(row).toBeVisible({ timeout: 90_000 });
  const id = await row.getAttribute("data-request");

  // Straight to the route, no PIN: refused, nothing booked.
  const bare = await page.request.patch(`/api/pocket-money/withdrawal-requests/${id}`, { data: { status: "approved", family_id: famId } });
  expect(bare.status()).toBe(403);
  expect((await bare.json()).error).toBe("pin_required");
  expect(balance()).toBe("1000");

  await row.getByTestId("money-request-approve").click();
  await typePin(page, "9999");
  await expect(page.getByRole("dialog").getByText(/Falscher PIN|Wrong PIN/)).toBeVisible({ timeout: 30_000 });
  expect(requests(`related_goal_id = ${sqlText(goalId)}`)).toBe("450:pending");
  await typePin(page, PIN);
  await expect.poll(() => requests(`related_goal_id = ${sqlText(goalId)}`), { timeout: 30_000 }).toBe("450:approved");
  expect(balance()).toBe("550");
  expect(one(`SELECT status FROM pocket_money_goals WHERE id = ${sqlText(goalId)}`)).toBe("bought");
  // Answered: below, with its status in words.
  await expect(page.getByTestId("money-request-decided").first()).toHaveAttribute("data-status", "approved", { timeout: 30_000 });
  // The PIN opened that decision, not Settings.
  expect(one(`SELECT count(*) FROM device_sessions WHERE family_id = ${sqlText(famId)} AND settings_unlocked_until IS NOT NULL`)).toBe("0");
  // And the history shows it.
  await expect(page.getByTestId("money-history-row").first()).toContainText("Fahrradklingel");
  await expect(page.getByTestId("money-history-row").first()).toContainText("−4,50");
});

test("Settings: a booking with Wofür, undone from its toast; after the window the server refuses", async ({ page }) => {
  test.setTimeout(240_000);
  await open(page, "/settings/pocket-money", "settings");
  await typePin(page, PIN, false);
  const card = page.getByTestId("pocket-money-account").filter({ hasText: "Lena" });
  await expect(card).toBeVisible({ timeout: 90_000 });

  await card.getByTestId("give-money").click();
  await page.getByTestId("amount-input").click();
  await page.keyboard.type("0,10");
  await page.getByTestId("amount-reason").fill("Geburtstag Oma");
  await page.getByTestId("amount-confirm").click();
  await expect.poll(balance, { timeout: 30_000 }).toBe("560");
  expect(one(`SELECT amount_cents || ':' || note FROM pocket_money_transactions WHERE account_id = ${sqlText(accountId)} AND type = 'manual_deposit'`)).toBe("10:Geburtstag Oma");

  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect.poll(balance, { timeout: 30_000 }).toBe("550");
  expect(one(`SELECT count(*) FROM pocket_money_transactions WHERE account_id = ${sqlText(accountId)} AND type = 'manual_deposit'`)).toBe("0");

  // A booking older than the window: refused, and it stays.
  const old = psqlRow(`SELECT (public.book_pocket_money(${sqlText(famId)}, ${sqlText(accountId)}, 200, 'manual_deposit', 'alt')->'transaction'->>'id')`);
  psql(`UPDATE pocket_money_transactions SET created_at = now() - interval '1 minute' WHERE id = ${sqlText(old)}`);
  const late = await page.request.post(`/api/pocket-money/transactions/${old}/undo`);
  expect(late.status()).toBe(409);
  expect((await late.json()).error).toBe("too_late");
  expect(balance()).toBe("750");
  // An allowance is never undone, however fresh.
  const allowance = psqlRow(`SELECT (public.book_pocket_money(${sqlText(famId)}, ${sqlText(accountId)}, 100, 'allowance', NULL)->'transaction'->>'id')`);
  const refused = await page.request.post(`/api/pocket-money/transactions/${allowance}/undo`);
  expect(refused.status()).toBe(409);
  expect(balance()).toBe("850");
});

test("Settings: a cleared allowance saves nothing; 7,50 saves 750", async ({ page }) => {
  test.setTimeout(180_000);
  psql(`UPDATE pocket_money_accounts SET apr_bps = 200 WHERE id = ${sqlText(accountId)}`);
  await open(page, "/settings/pocket-money", "allowance");
  await typePin(page, PIN, false);
  const card = page.getByTestId("pocket-money-account").filter({ hasText: "Lena" });
  const field = card.getByTestId("allowance-amount");
  await expect(field).toHaveValue("5", { timeout: 90_000 });
  await field.fill("");
  await field.blur();
  await expect(card.getByTestId("allowance-save")).toBeDisabled();
  await page.waitForTimeout(1_000);
  expect(one(`SELECT weekly_allowance_cents FROM pocket_money_accounts WHERE id = ${sqlText(accountId)}`)).toBe("500");

  await field.click();
  await page.keyboard.type("7,50");
  await card.getByTestId("allowance-save").click();
  await expect.poll(() => one(`SELECT weekly_allowance_cents FROM pocket_money_accounts WHERE id = ${sqlText(accountId)}`), { timeout: 30_000 }).toBe("750");
  // Keyboard and screen readers use percent. The database uses basis points.
  const rate = card.getByRole("slider", { name: "Jährlicher Zinssatz" });
  await expect(rate).toHaveAttribute("aria-valuenow", "2");
  await rate.press("ArrowRight");
  await expect.poll(() => one(`SELECT apr_bps FROM pocket_money_accounts WHERE id = ${sqlText(accountId)}`)).toBe("300");
  await expect(rate).toHaveAttribute("aria-valuenow", "3");
});

test("Settings: a monthly allowance is saved with its day, and the next date is that day", async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, "/settings/pocket-money", "monthly");
  await typePin(page, PIN, false);
  const card = page.getByTestId("pocket-money-account").filter({ hasText: "Lena" });
  const stored = () => one(`SELECT coalesce(allowance_month_day::text, '-') || ' ' || allowance_day_of_week || ' ' || allowance_interval_days FROM pocket_money_accounts WHERE id = ${sqlText(accountId)}`);
  const pick = async (label: string, option: string) => {
    await card.getByRole("combobox", { name: label }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };
  await expect(card.getByTestId("allowance-amount")).toBeVisible({ timeout: 90_000 });
  await pick("Taschengeld alle", "Monatlich");
  await pick("Taschengeld-Tag", "am 31.");
  await expect(card.getByText("In kürzeren Monaten wird am letzten Tag ausgezahlt.")).toBeVisible();
  await card.getByTestId("allowance-save").click();
  await expect.poll(stored, { timeout: 30_000 }).toBe("31 6 7");
  await expect(card.getByText(/jeden Monat/)).toBeVisible();
  const [y, m] = one(`SELECT to_char(family_today(${sqlText(famId)}), 'YYYY-MM')`).split("-").map(Number);
  await expect(card.getByText(new RegExp(`nächste \\S+ ${new Date(y, m, 0).getDate()}\\. `))).toBeVisible();

  await pick("Taschengeld alle", "Wöchentlich");
  await card.getByTestId("allowance-save").click();
  await expect.poll(stored, { timeout: 30_000 }).toBe("- 6 7");
  for (const allowance_month_day of [0, 32, 1.5, "1"]) {
    const r = await page.request.patch(`/api/pocket-money/accounts/${accountId}`, { data: { family_id: famId, allowance_month_day } });
    expect(r.status(), String(allowance_month_day)).toBe(400);
  }
});

test("a creature that grows with points: the money is right under it, above the rewards", async ({ page }) => {
  test.setTimeout(120_000);
  psql(`INSERT INTO creatures (family_id, person_id, grows_with) VALUES ('${famId}', '${kidId}', 'points')`);
  psql(`UPDATE pocket_money_accounts SET balance_cents = 2480 WHERE id = ${sqlText(accountId)}`);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, `/pocket-money?child=${kidId}`, "points");
  const money = page.getByText(/^24,80\s€$/).first();
  await expect(money).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("next-allowance")).toHaveCount(1);
  const rewards = page.getByTestId("rewards-panel");
  await expect(rewards).toBeVisible({ timeout: 30_000 });
  const top = async (l: typeof money) => (await l.boundingBox())!.y;
  expect(await top(money)).toBeLessThan(await top(rewards));
  expect(await top(money)).toBeLessThan(844);
  psql(`DELETE FROM creatures WHERE person_id = ${sqlText(kidId)}`);
});

test("two waiting requests for one goal: the first Ja buys it, the second is refused and books nothing", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, `/pocket-money?child=${kidId}`, "twice");
  // Two requests for one goal, as two screens at the same instant (or an old pair) leave them.
  const ball = psqlRow(`INSERT INTO pocket_money_goals (account_id, name, target_amount_cents, image_source) VALUES ('${accountId}', 'Ball', 300, 'url') RETURNING id`);
  const ids = [1, 2].map(() => psqlRow(`INSERT INTO pocket_money_withdrawal_requests (account_id, amount_cents, reason, related_goal_id) VALUES ('${accountId}', 300, 'Ball', '${ball}') RETURNING id`));
  const before = Number(balance());
  const decide = (id: string) => page.request.patch(`/api/pocket-money/withdrawal-requests/${id}`, { data: { status: "approved", family_id: famId, pin: PIN } });
  expect((await decide(ids[0])).status()).toBe(200);
  const second = await decide(ids[1]);
  expect(second.status()).toBe(409);
  expect((await second.json()).error).toBe("goal_closed");
  expect(Number(balance())).toBe(before - 300);
  expect(one(`SELECT status FROM pocket_money_goals WHERE id = ${sqlText(ball)}`)).toBe("bought");
  expect(requests(`related_goal_id = ${sqlText(ball)}`)).toBe("300:approved,300:pending");
});

test("the allowance takes whole cents only: -5,00 €, 5,5 cents and 10 billion are refused before anything is written", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, `/pocket-money?child=${kidId}`, "allowance-api");
  const before = one(`SELECT weekly_allowance_cents FROM pocket_money_accounts WHERE id = ${sqlText(accountId)}`);
  for (const weekly_allowance_cents of [-500, 5.5, 1e12]) {
    const r = await page.request.patch(`/api/pocket-money/accounts/${accountId}`, { data: { family_id: famId, weekly_allowance_cents } });
    expect(r.status(), String(weekly_allowance_cents)).toBe(400);
  }
  expect(one(`SELECT weekly_allowance_cents FROM pocket_money_accounts WHERE id = ${sqlText(accountId)}`)).toBe(before);
});

test("the child chooser keeps the linked child visible and switches with the keyboard on both pages", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 760 });
  const other = psqlRow(`INSERT INTO people (family_id, name, is_child)
    VALUES ('${famId}', 'Alexandra-Marie-Magdalena', true) RETURNING id`);
  psql(`INSERT INTO pocket_money_accounts (family_id, person_id, currency, balance_cents, weekly_allowance_cents, allowance_day_of_week)
    VALUES ('${famId}', '${other}', 'EUR', 200, 300, 6)`);
  psql(`INSERT INTO creatures (family_id, person_id) VALUES ('${famId}', '${other}'), ('${famId}', '${kidId}')`);

  // A tab in the Home card used to cancel its own click to keep the
  // surrounding link from opening. The balance stayed on the first child.
  psql(`INSERT INTO settings (family_id, key, value)
    VALUES ('${famId}', 'widget_visibility', '{"pocketMoney":true}')
    ON CONFLICT (family_id, key) DO UPDATE SET value = EXCLUDED.value`);
  await open(page, "/", "home");
  const widget = page.getByTestId("pocket-money-widget");
  const lena = widget.getByRole("radio", { name: "Lena", exact: true });
  const alexandra = widget.getByRole("radio", { name: "Alexandra-Marie-Magdalena" });
  await lena.click();
  await expect(lena).toBeChecked();
  await alexandra.click();
  await expect(alexandra).toBeChecked({ timeout: 3500 });
  await expect(page).toHaveURL(/\/$/);
  expect(await widget.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await expect(widget.locator("a button, button a")).toHaveCount(0);
  const account = widget.getByRole("link");
  await expect(account).toHaveAttribute("href", `/pocket-money?child=${other}`);
  await account.click();
  await expect(page.getByTestId("pocket-money-page")).toHaveAttribute("data-child", other);

  for (const route of ["pocket-money", "rewards"]) {
    await open(page, `/${route}?child=${other}`, route);
    const main = page.getByTestId(`${route}-page`);
    const chooser = page.getByTestId("child-chooser");
    const selected = chooser.locator('[data-state="on"]');
    await expect(main).toHaveAttribute("data-child", other);
    await expect(selected).toHaveText("Alexandra-Marie-Magdalena");
    await expect(selected).toBeInViewport({ ratio: 0.95 });
    await selected.press("ArrowRight");
    await expect(chooser.locator('[data-state="off"]')).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(main).toHaveAttribute("data-child", kidId);
    await expect(selected).toHaveText("Lena");
    await selected.click();
    await expect(main).toHaveAttribute("data-child", kidId);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  }
});
