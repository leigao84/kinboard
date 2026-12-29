import { expect, test, type Locator, type Page } from "@playwright/test";
import { execFileSync } from "child_process";
import { seedCreature } from "./helpers/creature-seed";
import { createOwnFamily, deleteOwnFamilies } from "./helpers/own-family";
import { establishSession } from "./session";
import { acquireWholeDatabase, dbContainer, releaseWholeDatabase } from "./whole-database";

/**
 * Points instead of euros, end to end on the screens (discussion #349): a
 * child in points mode sees their points and the rewards, asks for one, the
 * decision is refused without the settings PIN, a parent approves it behind
 * the PIN, and the points left show on the page and on the child's profile.
 * Needs FAMILY_CODE and a running stack.
 */
test.skip(!process.env.FAMILY_CODE, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial" });
const device = () => `point-rewards-ui-${test.info().project.name}`;
const prefix = () => `e2e-${device()}-`;
const TAG = "claude-ui";
const PIN = "4826";

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", sql],
    { encoding: "utf8" },
  ).trim();
}

let joinCode = "";
let childId = "";
const childName = "Mia";

test.beforeAll(async () => {
  await acquireWholeDatabase();
  try {
    // Both the starting balance and the settings PIN belong to this spec.
    // A real household may already have awards, pending requests or a PIN.
    const family = createOwnFamily(prefix());
    const familyId = family.id;
    joinCode = family.joinCode;
    childId = psql(`INSERT INTO people (family_id, name, is_child)
      VALUES ('${familyId}', '${childName}', true) RETURNING id`);
    expect(childId, "the family has a child").toMatch(/^[0-9a-f-]{36}$/);
    psql(`INSERT INTO pocket_money_accounts (family_id, person_id) VALUES ('${familyId}', '${childId}')`);
    seedCreature(psql, familyId, childId, { grows_with: "points" });
    psql(`INSERT INTO todo_point_awards (family_id, person_id, todo_id, completion_key, points)
      VALUES ('${familyId}', '${childId}', NULL, '${TAG}', 120)`);
    psql(`INSERT INTO point_rewards (family_id, title, cost_points, icon) VALUES
      ('${familyId}', '${TAG} movie night', 100, '🎬'), ('${familyId}', '${TAG} zoo', 500, NULL)`);
    psql(`INSERT INTO integration_secrets (family_id, key, value) VALUES ('${familyId}', 'settings_pin', '{"pin":"${PIN}"}')`);
  } finally {
    releaseWholeDatabase();
  }
});

test.afterAll(async () => {
  await acquireWholeDatabase();
  try {
    deleteOwnFamilies(prefix());
  } finally {
    releaseWholeDatabase();
  }
});

/** Clicks `opener` until `target` shows: under `next dev` a first click can land on a page about to remount. */
async function openUntil(opener: Locator, target: Locator): Promise<void> {
  await expect(opener).toBeVisible({ timeout: 30_000 });
  await expect(async () => {
    if (!(await target.isVisible())) await opener.click({ timeout: 2_000 });
    await expect(target).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

async function goto(page: Page, path: string) {
  await page.goto(path, { waitUntil: "domcontentloaded" });
}

const REDEEM = /^(Redeem|Einlösen|Échanger)$/;
const APPROVE = /^(Approve|Genehmigen|Approuver)$/;

test("a child redeems with points, the decision needs the PIN, and what is left shows everywhere", async ({ page }) => {
  // Five screens in one story; each first visit compiles under `next dev`.
  test.setTimeout(180_000);
  await establishSession(page, joinCode, device());

  // The child's page: 120 points, a reward they can afford and one they can't.
  await goto(page, `/pocket-money?child=${childId}`);
  const panel = page.getByTestId("rewards-panel");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("points-balance")).toContainText("120");
  const movie = panel.getByTestId("reward-card").filter({ hasText: `${TAG} movie night` });
  const zoo = panel.getByTestId("reward-card").filter({ hasText: `${TAG} zoo` });
  // The catalogue is its own request and can land after the points: wait for the cards.
  await expect(zoo).toBeVisible({ timeout: 30_000 });
  // Not affordable: reachable (aria-disabled, not disabled) and explained by the line beside it.
  await expect(zoo.getByRole("button", { name: REDEEM })).toHaveAttribute("aria-disabled", "true");
  await expect(movie.getByRole("button", { name: REDEEM })).not.toHaveAttribute("aria-disabled");

  // Asking: a confirmation, then a pending request and nothing spent.
  const confirm = page.getByRole("alertdialog");
  await openUntil(movie.getByRole("button", { name: REDEEM }), confirm);
  await confirm.getByRole("button", { name: REDEEM }).click();
  // The first request compiles the route under `next dev`: allow for it.
  await expect(page.getByTestId("redemptions-pending")).toContainText(`${TAG} movie night`, { timeout: 30_000 });
  const redemption = psql(`SELECT id || '|' || status || '|' || cost_points FROM point_redemptions
    WHERE person_id = '${childId}' AND title LIKE '${TAG}%'`);
  const [redemptionId, status, cost] = redemption.split("|");
  expect([status, cost]).toEqual(["pending", "100"]);
  // The big number is what can be spent now: 20, with the 100 held for a parent's yes beside it.
  await expect(page.getByTestId("points-balance")).toContainText("20");
  await expect(page.getByTestId("points-balance")).not.toContainText("120");
  await expect(page.getByTestId("points-pending")).toContainText("100");
  // The movie night is asked for: it says so instead of offering Redeem twice.
  await expect(movie.getByTestId("reward-requested")).toBeVisible();
  await expect(movie.getByRole("button", { name: REDEEM })).toHaveCount(0);

  // The child's own screen cannot approve it: no settings unlock, no decision.
  const refused = await page.request.patch(`/api/rewards/redemptions/${redemptionId}`, { data: { status: "approved" } });
  expect(refused.status()).toBe(403);
  expect(await refused.json()).toEqual({ error: "pin_required" });
  expect(psql(`SELECT status FROM point_redemptions WHERE id = '${redemptionId}'`)).toBe("pending");

  // A parent: Settings asks for the PIN, then the request waits in the inbox.
  // Settings -> Creatures & rewards since RFC-017.
  await goto(page, "/settings/creatures");
  const digits = page.locator('input[data-pin-digit]');
  await expect(digits.first()).toBeVisible({ timeout: 30_000 });
  for (let i = 0; i < PIN.length; i++) await digits.nth(i).fill(PIN[i]);
  const inbox = page.getByTestId("redemption-inbox");
  await expect(inbox).toContainText(`${TAG} movie night`, { timeout: 30_000 });
  await expect(inbox).toContainText(childName);
  await expect(page.getByTestId(`creature-card-${childId}`).getByTestId("creature-points-summary")).toBeVisible();
  await inbox.getByRole("button", { name: APPROVE }).first().click();
  await expect(inbox).toBeHidden({ timeout: 15_000 });
  expect(psql(`SELECT status || '|' || (decided_by_device_id IS NOT NULL) FROM point_redemptions WHERE id = '${redemptionId}'`))
    .toBe("approved|true");

  // Back on the child's page: 20 left.
  await goto(page, `/pocket-money?child=${childId}`);
  await expect(page.getByTestId("points-balance")).toContainText("20", { timeout: 30_000 });
  await expect(page.getByTestId("points-balance")).not.toContainText("120");

  // The child's profile: the points to spend and the way to the rewards.
  await goto(page, "/");
  const dialog = page.getByRole("dialog");
  await openUntil(page.getByRole("button", { name: new RegExp(`^${childName} — `) }), dialog);
  const tile = dialog.getByTestId("profile-points");
  await expect(tile).toContainText("20");
  await expect(tile).toContainText(/Points to spend|Punkte zum Einlösen/);
  await expect(dialog.getByTestId("profile-rewards-link")).toHaveAttribute("href", `/rewards?child=${childId}`);
});
