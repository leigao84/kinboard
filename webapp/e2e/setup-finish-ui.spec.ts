import { expect, test, type Page } from "@playwright/test";
import { createThrowawayFamily, deleteThrowawayFamily, gotoAfterJoin } from "./throwaway-family";

/**
 * The last steps of the setup and the PIN's number pad on a real screen (#914):
 *
 * - the PIN is set by tapping, on a phone without its keyboard coming up;
 * - on a 320px phone and a low one the pad fits, its keys are 48px, and a
 *   dialog's buttons stay in sight;
 * - the last page lists the steps, leads to one and back, also by way of
 *   Google, and shows a device as soon as it has joined.
 *
 * In a family of its own (`claude-finish-*`). SHOT_DIR keeps screenshots.
 */
test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");
test.use({ serviceWorkers: "block", locale: "en-US" });
test.describe.configure({ timeout: 240_000 });

let family: { id: string; name: string } | null = null;
test.beforeEach(async ({ page }, info) => {
  const name = `claude-finish-${info.project.name}-${Date.now()}`;
  await page.goto("/join", { waitUntil: "domcontentloaded" });
  family = { id: await createThrowawayFamily(page, name), name };
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  if (family) await deleteThrowawayFamily(page, family.id, family.name);
  family = null;
});

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const pad = (page: Page) => page.getByTestId("pin-pad");
async function tapPin(page: Page, pin: string) {
  for (const digit of pin) await pad(page).getByRole("button", { name: digit, exact: true }).click();
}

test("the PIN is set on the pad, a step is caught up on and led back from, and a new device appears", async ({ page, browser }) => {
  await gotoAfterJoin(page, "/setup/pin");
  const prompt = page.getByTestId("setup-pin-prompt");
  await expect(prompt).toBeVisible({ timeout: 60_000 });
  await tapPin(page, "47");
  await pad(page).getByRole("button", { name: "Delete the last digit" }).click();
  await tapPin(page, "711");
  await expect(prompt).toHaveText("Enter them again");
  await expect(page.locator("#setup-pin-0")).toBeFocused();
  const set = page.waitForResponse((r) => r.url().includes("/api/pin") && r.request().method() === "POST");
  // The pad and the keyboard take turns.
  await tapPin(page, "4");
  await page.keyboard.type("7");
  await tapPin(page, "11");
  expect((await set).status()).toBe(200);
  await expect(page.getByTestId("setup-pin-saved")).toBeVisible();
  await expect(page.getByTestId("wizard-skip")).toHaveCount(0);
  await page.getByTestId("wizard-continue").click();

  const summary = page.getByTestId("setup-summary");
  await expect(summary).toBeVisible({ timeout: 60_000 });
  await expect(summary.locator('[data-step="pin"]')).toHaveAttribute("data-done", "true");
  const people = summary.locator('[data-step="people"]');
  await people.getByRole("link").click();
  await expect(page).toHaveURL(/\/setup\/people\?from=done$/, { timeout: 60_000 });
  await page.getByRole("textbox", { name: "Name" }).fill("Mia");
  await page.getByTestId("wizard-continue").click();
  await expect(page).toHaveURL(/\/setup\/done$/, { timeout: 60_000 });
  await expect(people).toHaveAttribute("data-done", "true", { timeout: 60_000 });
  await expect(people.getByRole("img", { name: "Mia" })).toBeVisible();

  const code = await page.getByTestId("setup-join-code").innerText();
  const devices = page.getByTestId("setup-devices").getByRole("listitem");
  await expect(devices).toHaveCount(1);
  const context = await browser.newContext({ serviceWorkers: "block", baseURL: new URL(page.url()).origin });
  try {
    const joined = await context.request.post("/api/session/join", {
      headers: { Origin: new URL(page.url()).origin },
      data: { joinCode: code, deviceName: "claude-phone", hardwareId: `e2e-${family!.name}-2` },
    });
    expect(joined.status()).toBe(200);
  } finally {
    await context.close();
  }
  await expect(devices.filter({ hasText: "claude-phone, just now" })).toBeVisible({ timeout: 30_000 });

  for (const [width, height] of [[320, 568], [390, 844], [1080, 1920], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    expect(await sideways(page), `${width}px`).toBeLessThanOrEqual(0);
  }
});

test("connecting Google from a step caught up on comes back to the last page, with the code still there", async ({ page }) => {
  await page.route("**/api/google/configured", (r) => r.fulfill({ json: { configured: true } }));
  // Stands in for Google: straight back, the way the callback answers for this start.
  const starts: (string | null)[] = [];
  await page.route("**/api/google/auth?**", (r) => {
    starts.push(new URL(r.request().url()).searchParams.get("from"));
    return r.fulfill({ status: 200, contentType: "text/html", body: '<script>location.replace("/setup/calendar?from=done&success=true")</script>' });
  });
  await gotoAfterJoin(page, "/setup/done");
  const code = page.getByTestId("setup-join-code");
  await expect(code).toBeVisible({ timeout: 60_000 });
  const shown = await code.innerText();
  await page.getByTestId("setup-summary").locator('[data-step="calendar"]').getByRole("link").click();
  await page.getByTestId("setup-google").getByRole("button").click({ timeout: 60_000 });
  await expect.poll(() => starts, { timeout: 60_000 }).toEqual(["setup-done"]);
  await expect(page).toHaveURL(/\/setup\/calendar\?from=done$/, { timeout: 60_000 });
  await page.getByTestId("wizard-skip").click();
  await expect(page).toHaveURL(/\/setup\/done$/, { timeout: 60_000 });
  await expect(code).toHaveText(shown, { timeout: 60_000 });
});

test("the pad fits the smallest screens, and a dialog keeps its buttons in sight", async ({ page }) => {
  await page.route(/\/api\/pin(\?|$)/, (r) => r.fulfill({ json: r.request().method() === "GET" ? { set: false } : { success: true } }));
  // Rounded: a 48 px key can measure 47.99997.
  const keys = () => pad(page).getByRole("button").evaluateAll((all) => all.map((b) => { const r = b.getBoundingClientRect(); return Math.round(Math.min(r.width, r.height)); }));

  await gotoAfterJoin(page, "/setup/pin");
  await expect(pad(page)).toBeVisible({ timeout: 60_000 });
  for (const [width, height] of [[320, 568], [390, 844], [844, 390], [1080, 1920]]) {
    await page.setViewportSize({ width, height });
    expect(Math.min(...(await keys())), `${width}x${height}`).toBeGreaterThanOrEqual(48);
    expect(await sideways(page), `${width}x${height}`).toBeLessThanOrEqual(0);
  }

  // The dialog a refused request opens: the Home Assistant test, which needs the PIN.
  await page.route("**/api/homeassistant", (r) => r.fulfill({ status: 403, json: { error: "pin_required" } }));
  await gotoAfterJoin(page, "/setup/homeassistant");
  await page.locator("#ha-url").fill("http://ha.example:8123", { timeout: 60_000 });
  await page.locator("#ha-token").fill("example");
  await page.getByRole("button", { name: "Test connection" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  for (const [width, height] of [[320, 480], [390, 844], [844, 390], [1080, 1920]]) {
    await page.setViewportSize({ width, height });
    await expect(dialog.getByRole("button", { name: "Cancel" }), `${width}x${height}`).toBeInViewport({ ratio: 1 });
    expect(Math.min(...(await keys())), `${width}x${height}`).toBeGreaterThanOrEqual(48);
    // The last key can be reached: in sight, or a scroll inside the dialog away.
    const zero = pad(page).getByRole("button", { name: "0", exact: true });
    await zero.scrollIntoViewIfNeeded();
    await zero.click({ trial: true });
  }
});

test("a request for the garage door fits a phone without scrolling, so no key is under the buttons", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/assistant-actions", (r) => {
    const now = Date.now();
    return r.fulfill({ json: { now: new Date(now).toISOString(), requests: [{
      id: "r1", client_name: "Claude", description: "open the garage door (Driveway, left side)", kind: "home_action", data: null, status: "pending",
      created_at: new Date(now).toISOString(), expires_at: new Date(now + 90_000).toISOString(),
    }] } });
  });
  await gotoAfterJoin(page, "/todos");
  await expect(pad(page)).toBeVisible({ timeout: 60_000 });
  const hidden = await page.getByTestId("assistant-action-overlay").evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(hidden).toBeLessThanOrEqual(1);
  const zero = await pad(page).getByRole("button", { name: "0", exact: true }).boundingBox();
  const deny = await page.getByRole("alertdialog").getByRole("button", { name: "Deny" }).boundingBox();
  expect(zero!.y + zero!.height).toBeLessThanOrEqual(deny!.y);
});
