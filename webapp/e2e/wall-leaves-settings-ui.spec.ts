import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * A wall screen goes back to Home after ten minutes without a touch, also out
 * of Settings with a form open and something typed in it: nobody comes back to
 * finish it there, and the wall would show a form for good. Any other screen
 * keeps its form. Unsaved changes in the layout editor are kept for when
 * somebody opens it again.
 *
 * Needs FAMILY_CODE and a running stack; the ten minutes pass on a fake clock.
 */
test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE and a running stack");
test.use({ serviceWorkers: "block", locale: "en-US", viewport: { width: 1080, height: 1920 } });
test.describe.configure({ timeout: 300_000 });

const PREFIX = "e2e-wall-leaves-settings-";
let family: OwnFamily;
const sql = (query: string) =>
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-q", "-c", query], { encoding: "utf8" }).trim();

test.beforeAll(() => {
  family = createOwnFamily(PREFIX);
  sql(`INSERT INTO settings (family_id, key, value) VALUES ('${family.id}', 'screensaver', '{"screensaverTimeout": 0}')`);
});
test.afterAll(() => {
  if (family) deleteOwnFamilies(PREFIX);
});

/** This browser as a screen of the family, a wall screen or not, at `path`, with a clock the test moves. */
async function open(page: Page, path: string, wall: boolean) {
  const name = wall ? "claude-wall-settings" : "claude-tablet-settings";
  await page.clock.install();
  await establishSession(page, family.joinCode, name);
  sql(`UPDATE devices SET is_kiosk = ${wall} WHERE family_id = '${family.id}' AND name = '${name}'`);
  await page.goto("about:blank");
  await page.goto(path, { waitUntil: "domcontentloaded" });
  // The screen has read what it is: only a wall screen has this mark.
  if (wall) await expect(page.locator("html[data-kiosk]")).toBeAttached({ timeout: 90_000 });
}
const minutes = (page: Page, n: number) => page.clock.fastForward(n * 60_000);
const path = (page: Page) => new URL(page.url()).pathname;

async function typeName(page: Page) {
  await page.getByRole("button", { name: "Add", exact: false }).first().click({ timeout: 90_000 });
  const field = page.getByRole("dialog").getByRole("textbox").first();
  await field.fill("Grandma");
  return field;
}

test("a wall screen leaves a half filled form in Settings after ten minutes, not before", async ({ page }) => {
  await open(page, "/settings/people", true);
  await typeName(page);
  await minutes(page, 9);
  expect(path(page)).toBe("/settings/people");
  await expect(page.getByRole("dialog")).toBeVisible();
  await minutes(page, 2);
  await expect.poll(() => path(page), { timeout: 120_000 }).toBe("/");
  await expect(page.locator(".festival-grid")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Home can be used: nothing the dialog put on the page is left behind.
  expect(await page.evaluate(() => getComputedStyle(document.body).pointerEvents)).toBe("auto");
});

test("a tablet keeps its form", async ({ page }) => {
  await open(page, "/settings/people", false);
  const field = await typeName(page);
  await minutes(page, 12);
  await page.waitForTimeout(2_000);
  expect(path(page)).toBe("/settings/people");
  await expect(field).toHaveValue("Grandma");
});

for (const updated of [false, true]) test(`unsaved changes in the layout editor are kept when a wall screen leaves it${updated ? ", also by a real page load after an update of the server" : ""}`, async ({ page }) => {
  const asked: string[] = [];
  await open(page, "/settings/layouts", true);
  const created = await page.request.post("/api/layouts", { data: { grid: 48, name: "claude-wall-draft", width: 1080, height: 1920, from: "builtin" } });
  expect(created.status(), await created.text()).toBe(201);
  const { id } = (await created.json()).layout as { id: string };
  const settled = async () => {
    await page.goto("about:blank");
    await page.goto(`/settings/layouts/${id}`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-editor-item=date]")).toBeVisible({ timeout: 90_000 });
  };
  await settled();
  await page.locator("[data-editor-item=date] [data-editor-box]").click();
  await page.keyboard.press("ArrowRight");
  const kept = () => page.evaluate((layout) => sessionStorage.getItem(`tiedenwerk_layout_draft:48:${layout}`), id);
  await expect.poll(kept).not.toBeNull();
  const draft = await kept();
  page.on("dialog", (d) => {
    asked.push(d.type());
    void d.accept().catch(() => undefined);
  });
  // The router loads the page anew when its own request for it comes to nothing.
  if (updated) await page.route(/\?_rsc=/, (route) => route.abort());
  await minutes(page, 11);
  // Straight to Home: nobody is there to answer "save or discard?".
  await expect.poll(() => path(page), { timeout: 120_000 }).toBe("/");
  await expect(page.locator(".festival-grid")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("leave-dialog")).toHaveCount(0);
  expect(asked).toEqual([]);
  if (updated) await page.unrouteAll({ behavior: "ignoreErrors" });
  await settled();
  await expect(page.getByTestId("editor-draft-notice")).toBeVisible({ timeout: 60_000 });
  expect(await kept()).toBe(draft);
});
