import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "child_process";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";
import { gotoAfterJoin } from "./throwaway-family";
import { routeSetting } from "./helpers/route-setting";

/**
 * Settings → Games → which games are on the shelf (discussion #282: "only
 * the puzzle"). Switched off in Settings, a game leaves the hub, its own
 * address says it is hidden and leads back, and with none left the Games
 * button leaves the navigation. The choice is the family's. Needs the stack
 * (FAMILY_CODE); the family's games setting is put back afterwards.
 */

const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial" });
// The service worker would otherwise answer settings reads from its cache.
test.use({ serviceWorkers: "block" });

const DEVICE = "claude-games-choice";
const ALL = ["jigsaw", "minesweeper", "sudoku", "words", "trivia", "solitaire"];
let familyId = "";
let savedPlugins: unknown = null;
let savedHidden: unknown = null;

async function getSetting(page: Page, key: string): Promise<unknown> {
  const res = await page.request.get(`/api/settings?family_id=${familyId}&key=${key}`);
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { value: unknown }).value ?? null;
}

async function putSetting(page: Page, key: string, value: unknown) {
  const res = await page.request.put("/api/settings", { data: { family_id: familyId, key, value } });
  expect(res.status(), `${key} saved`).toBe(200);
}

async function restore(page: Page, key: string, value: unknown) {
  if (value === null) {
    await page.request.delete("/api/settings", { data: { family_id: familyId, key } });
  } else {
    await putSetting(page, key, value);
  }
}

const settle = (page: Page) => page.waitForTimeout(2_500); // WebKit: the app's own re-navigation lands first

test.beforeEach(async ({ page }) => {
  await establishSession(page, familyCode!, DEVICE);
  const store = (await page.context().cookies()).find((c) => c.name === "tiedenwerk-family");
  familyId = JSON.parse(decodeURIComponent(store!.value)).state.family.id;
  savedPlugins = await getSetting(page, "enabled_plugins");
  savedHidden = await getSetting(page, "hidden_games");
  const plugins = (savedPlugins && typeof savedPlugins === "object" ? savedPlugins : {}) as Record<string, boolean>;
  await putSetting(page, "enabled_plugins", { ...plugins, games: true });
  await restore(page, "hidden_games", null);
});

test.afterEach(async ({ page }) => {
  await restore(page, "hidden_games", savedHidden);
  await restore(page, "enabled_plugins", savedPlugins);
});

test.afterAll(() => {
  execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", `DELETE FROM devices WHERE hardware_id = 'e2e-${DEVICE}'`],
    { encoding: "utf8" },
  );
});

test("only the puzzle: five games switched off in Settings leave the shelf, and their pages say so", async ({ page }) => {
  test.setTimeout(180_000);
  await gotoAfterJoin(page, "/settings/games"); // WebKit: the join's own redirect may interrupt

  const library = page.locator("#library");
  await expect(library.locator("[data-game]")).toHaveCount(ALL.length, { timeout: 30_000 });

  for (const id of ALL.filter((g) => g !== "jigsaw")) {
    const toggle = library.locator(`[data-game="${id}"]`).getByRole("switch");
    // Enabled once the family's saved choice has loaded (a cold dev server is slow).
    await expect(toggle).toBeEnabled({ timeout: 30_000 });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked({ timeout: 15_000 });
    await expect(toggle).toBeEnabled({ timeout: 15_000 });
    // The row stays to switch it back on, but no longer opens the game.
    await expect(library.locator(`a[href="/games/${id}"]`)).toHaveCount(0);
  }
  expect(await getSetting(page, "hidden_games")).toEqual(["minesweeper", "sudoku", "words", "trivia", "solitaire"]);

  // The shelf: the puzzle alone.
  await settle(page);
  await gotoAfterJoin(page, "/games");
  await expect(page.locator('main a[href="/games/jigsaw"]')).toBeVisible({ timeout: 30_000 });
  for (const id of ALL.filter((g) => g !== "jigsaw")) {
    await expect(page.locator(`main a[href="/games/${id}"]`)).toHaveCount(0);
  }
  await expect(page.locator('nav a[href="/games"]').filter({ visible: true }).first()).toBeVisible();

  // A typed address to a hidden game: a friendly page with the way back.
  await settle(page);
  await gotoAfterJoin(page, "/games/sudoku");
  const notice = page.getByTestId("game-hidden");
  await expect(notice).toBeVisible({ timeout: 30_000 });
  await expect(notice).toContainText(/Dieses Spiel ist ausgeblendet|This game is hidden|Ce jeu est masqué|此游戏已隐藏/);
  await notice.locator('a[href="/games"]').click();
  await expect(page).toHaveURL(/\/games$/);
  await expect(page.locator('main a[href="/games/jigsaw"]')).toBeVisible({ timeout: 30_000 });

  // The puzzle itself still plays.
  await settle(page);
  await gotoAfterJoin(page, "/games/jigsaw");
  await expect(page.locator("main h1")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("game-hidden")).toHaveCount(0);
  await expect(page.locator("main .kb-game").first()).toBeVisible({ timeout: 30_000 });
});

test("two switches flipped quickly both stick, even while the reread is slow", async ({ page }) => {
  test.setTimeout(120_000);
  // A slow board: every read of the choice takes 4 s, so the reread after the
  // first save is still on its way when the second switch is flipped.
  let reads = 0;
  await routeSetting(page, "hidden_games", async () => {
    reads++;
    await new Promise((r) => setTimeout(r, 4_000));
    return "stored" as const;
  });
  await gotoAfterJoin(page, "/settings/games");
  const library = page.locator("#library");
  const sudoku = library.locator('[data-game="sudoku"]').getByRole("switch");
  const words = library.locator('[data-game="words"]').getByRole("switch");
  await expect(sudoku).toBeEnabled({ timeout: 30_000 });
  const saved = page.waitForResponse((r) => r.url().includes("/api/settings") && r.request().method() === "PUT");
  await sudoku.click();
  await saved;
  // Straight after the first save answered, before its reread is back.
  await words.click();
  await expect.poll(() => getSetting(page, "hidden_games"), { timeout: 20_000 }).toEqual(["sudoku", "words"]);
  // And it stays so once the slow rereads have landed.
  await page.waitForTimeout(5_000);
  expect(await getSetting(page, "hidden_games")).toEqual(["sudoku", "words"]);
  await expect(sudoku).not.toBeChecked();
  await expect(words).not.toBeChecked();
  expect(reads).toBeGreaterThan(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("with every game off, Games leaves the navigation and the shelf says why", async ({ page }) => {
  test.setTimeout(120_000);
  await gotoAfterJoin(page, "/");
  const gamesLink = page.locator('nav a[href="/games"]');
  // A cold dev server compiles Home first; the plugin flags come after.
  await expect(gamesLink.filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 });

  await putSetting(page, "hidden_games", ALL);
  await settle(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('nav a[href="/todos"]').filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 });
  await expect(gamesLink).toHaveCount(0, { timeout: 15_000 });

  await settle(page);
  await gotoAfterJoin(page, "/games");
  await expect(page.getByTestId("games-none-shown")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('main a[href^="/games/"]')).toHaveCount(0);
});

test("with Games switched off under Plugins, no game opens by its address either", async ({ page }) => {
  test.setTimeout(120_000);
  const plugins = (savedPlugins && typeof savedPlugins === "object" ? savedPlugins : {}) as Record<string, boolean>;
  await putSetting(page, "enabled_plugins", { ...plugins, games: false });
  await gotoAfterJoin(page, "/games/sudoku");
  const off = page.getByTestId("games-off");
  await expect(off).toBeVisible({ timeout: 30_000 });
  await expect(off).toContainText(/Spiele sind ausgeschaltet|Games are switched off|Les jeux sont désactivés|游戏已关闭/);
  await expect(page.locator("main .kb-game")).toHaveCount(0);
  await settle(page);
  await gotoAfterJoin(page, "/games");
  await expect(page.getByTestId("games-off")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('main a[href^="/games/"]')).toHaveCount(0);
});

test("the settings route refuses a list it could not honour", async ({ page }) => {
  for (const value of [["chess"], ["sudoku", "sudoku"], { hidden: ["sudoku"] }, "sudoku"]) {
    const res = await page.request.put("/api/settings", { data: { family_id: familyId, key: "hidden_games", value } });
    expect(res.status(), JSON.stringify(value)).toBe(400);
  }
});
