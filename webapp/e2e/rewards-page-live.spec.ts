import { test, expect, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { establishSession } from "./session";
import { psql, psqlRow, sqlText } from "./helpers/assistant-connect";

/**
 * The Rewards page in a browser, the way a family uses it on one screen
 * (the page redesign, review of #870):
 *
 *   - a child asks for a reward: the points it holds stop being free;
 *   - "Withdraw" takes it back, no PIN, and the points are free again;
 *   - asked again, "Yes" asks for the settings PIN: a wrong one is refused
 *     and nothing is decided, the right one approves;
 *   - that PIN opened the decision, not Settings: "Manage" on the same
 *     screen asks for the PIN again, and the server recorded no unlock at
 *     all (review B1, re-review R1).
 *
 * A throwaway family `claude-rp-*` with a PIN, removed afterwards. Needs
 * FAMILY_CODE (a running stack and server, PLAYWRIGHT_BASE_URL).
 */

const P = "claude-rp-";
const PIN = "2468";

test.describe.configure({ mode: "serial" });
test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE and a running stack");
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });

let famId = "";
let code = "";
let kidId = "";

function purge(id: string) {
  if (!id) return;
  psql(`DELETE FROM scheduled_notifications WHERE family_id = ${sqlText(id)}`);
  psql(`DELETE FROM point_redemptions WHERE family_id = ${sqlText(id)}`);
  psql(`DELETE FROM point_rewards WHERE family_id = ${sqlText(id)}`);
  psql(`DELETE FROM todo_point_awards WHERE family_id = ${sqlText(id)}`);
  psql(`DELETE FROM creatures WHERE family_id = ${sqlText(id)}`);
  psql(`DELETE FROM devices WHERE family_id = ${sqlText(id)}`);
  // The cascade stops at the soft-delete trigger on people: delete twice.
  for (let i = 0; i < 2; i++) psql(`DELETE FROM people WHERE family_id = ${sqlText(id)}`);
  psql(`DELETE FROM integration_secrets WHERE family_id = ${sqlText(id)}`);
  psql(`DELETE FROM settings WHERE family_id = ${sqlText(id)}`);
  psql(`DELETE FROM families WHERE id = ${sqlText(id)}`);
}

const pendingRows = () => psql(`SELECT count(*) FROM point_redemptions WHERE family_id = ${sqlText(famId)} AND status = 'pending'`);

test.beforeAll(() => {
  for (const id of psql(`SELECT string_agg(id::text, ',') FROM families WHERE name LIKE '${P}%'`).split(",").filter(Boolean)) purge(id);
  code = `RP${randomBytes(4).toString("hex").toUpperCase()}`;
  famId = psqlRow(`INSERT INTO families (name, join_code, setup_completed) VALUES ('${P}family', '${code}', true) RETURNING id`);
  kidId = psqlRow(`INSERT INTO people (family_id, name, is_child) VALUES ('${famId}', '${P}kid', true) RETURNING id`);
  psql(`INSERT INTO creatures (person_id, family_id) VALUES ('${kidId}', '${famId}')`);
  psql(`INSERT INTO todo_point_awards (family_id, person_id, completion_key, points) VALUES ('${famId}', '${kidId}', '${P}award', 100)`);
  psql(`INSERT INTO point_rewards (family_id, title, cost_points, icon) VALUES ('${famId}', '${P}ice', 30, '🍦')`);
  // Festivals off: the page's festival line is not what this tests.
  psql(`INSERT INTO settings (family_id, key, value) VALUES ('${famId}', 'festivals', '{"enabled": false, "chosen": null}'::jsonb)`);
  psql(`INSERT INTO integration_secrets (family_id, key, value) VALUES ('${famId}', 'settings_pin', '{"pin":"${PIN}"}')`);
});

test.afterAll(() => {
  purge(famId);
  expect(psql(`SELECT count(*) FROM families WHERE name LIKE '${P}%'`)).toBe("0");
});

async function ask(page: Page) {
  const card = page.getByTestId("reward-card").filter({ hasText: `${P}ice` });
  await card.getByTestId("reward-redeem").click();
  await page.getByRole("alertdialog").getByRole("button", { name: /^(Redeem|Einlösen)$/ }).click();
  await expect(page.getByTestId("request-pending")).toHaveCount(1, { timeout: 30_000 });
}

test("ask, withdraw with no PIN, then Yes: a wrong PIN is refused, the right one approves and opens only that decision", async ({ page }) => {
  test.setTimeout(240_000);
  await establishSession(page, code, `${P}screen`);
  await page.goto(`/rewards?child=${kidId}`, { waitUntil: "domcontentloaded" });
  const balance = page.getByTestId("points-balance");
  await expect(balance).toContainText("100", { timeout: 90_000 });

  // Ask: 30 held, 70 free, and the card says it is asked for.
  await ask(page);
  await expect(balance).toContainText("70");
  await expect(page.getByTestId("points-pending")).toContainText("30");
  await expect(page.getByTestId("reward-card").filter({ hasText: `${P}ice` }).getByTestId("reward-requested")).toBeVisible();
  expect(pendingRows()).toBe("1");

  // Withdraw: no PIN dialog, the request is gone, the points are free again.
  await page.getByTestId("request-withdraw").click();
  await expect(page.getByTestId("request-pending")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(balance).toContainText("100");
  expect(pendingRows()).toBe("0");

  // Ask again, then Yes: the PIN first.
  await ask(page);
  await page.getByTestId("request-approve").click();
  const dialog = page.getByRole("dialog");
  const digits = dialog.locator('input[data-pin-digit]');
  await expect(digits.first()).toBeVisible({ timeout: 15_000 });
  for (let i = 0; i < 4; i++) await digits.nth(i).fill("9");
  await expect(dialog.getByText(/Wrong PIN|Falscher PIN/)).toBeVisible({ timeout: 30_000 });
  expect(pendingRows()).toBe("1");
  for (let i = 0; i < PIN.length; i++) await digits.nth(i).fill(PIN[i]);
  await expect(page.getByTestId("request-pending")).toHaveCount(0, { timeout: 30_000 });
  expect(psql(`SELECT status FROM point_redemptions WHERE family_id = ${sqlText(famId)}`)).toBe("approved");
  await expect(balance).toContainText("70");

  // The PIN opened that decision, not Settings: no browser unlock left behind...
  expect(await page.evaluate(() => sessionStorage.getItem("tiedenwerk_settings_unlock"))).toBeNull();
  // ...none on the server either: the PIN came with the decision and was stored nowhere...
  expect(psql(`SELECT count(*) FROM device_sessions WHERE family_id = ${sqlText(famId)} AND settings_unlocked_until IS NOT NULL`)).toBe("0");
  // ...and "Manage" on the same screen asks for the PIN again.
  await page.getByTestId("rewards-manage").click();
  await expect(page).toHaveURL(/\/settings\/creatures/, { timeout: 60_000 });
  await expect(page.locator('input[data-pin-digit]').first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("redemption-inbox")).toHaveCount(0);
});
