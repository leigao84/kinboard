import { expect, test, type Page } from "@playwright/test";
import { createThrowawayFamily, deleteThrowawayFamily, gotoAfterJoin } from "./throwaway-family";

/**
 * First run and the settings PIN on a real screen (#914):
 *
 * - the wizard's PIN step does not go on while the PIN was typed only once;
 * - Settings stays open while it is used, and a lock covers the page with
 *   what was typed still on it;
 * - "Add person" is empty after "Edit person" was closed with Esc or X;
 * - a dialog opened from state, a failed join and a PIN that could not be
 *   checked all leave the focus where one goes on typing;
 * - Google in the wizard comes back to the wizard;
 * - the wall screen is chosen when a device gets its name.
 *
 * The last setup page needs a built app: under `next dev`, React's strict mode
 * leaves it on "Finishing setup…".
 *
 * In a family of its own (`claude-flow-*`). SHOT_DIR keeps screenshots.
 */
test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");
test.use({ serviceWorkers: "block", locale: "en-US" });
test.describe.configure({ timeout: 240_000 });

const SHOT_DIR = process.env.SHOT_DIR;
async function shot(page: Page, name: string) {
  if (!SHOT_DIR) return;
  const before = page.viewportSize()!;
  for (const [width, height] of [[390, 844], [1080, 1920]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${SHOT_DIR}/${test.info().project.name}-${name}-${width}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize(before);
}

let family: { id: string; name: string } | null = null;
test.beforeEach(async ({ page }, info) => {
  const name = `claude-flow-${info.project.name}-${Date.now()}`;
  await page.goto("/join", { waitUntil: "domcontentloaded" });
  family = { id: await createThrowawayFamily(page, name), name };
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  if (family) await deleteThrowawayFamily(page, family.id, family.name);
  family = null;
});

const pinBoxes = (page: Page) => page.locator('input[inputmode="numeric"]');

/** A family with a PIN as the page sees it; counts what it asks the server. */
async function stubPin(page: Page) {
  const asked = { verify: 0, renew: 0, answer: { status: 200, json: { valid: true } as object } as { status: number; json: object; headers?: Record<string, string> } };
  await page.route(/\/api\/pin(\?|$)/, (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { set: true } });
    const action = route.request().postDataJSON().action as "verify" | "renew";
    asked[action]++;
    return route.fulfill(action === "verify" ? asked.answer : { json: { success: true } });
  });
  return asked;
}

async function typePin(page: Page) {
  await expect(pinBoxes(page).first()).toBeFocused();
  await page.keyboard.type("4711", { delay: 40 });
}

test("the wizard's PIN step stays until the PIN was typed twice, or is skipped", async ({ page }) => {
  await gotoAfterJoin(page, "/setup/pin");
  const prompt = page.getByTestId("setup-pin-prompt");
  await expect(prompt).toBeVisible({ timeout: 60_000 });
  await page.locator("#setup-pin-0").click();
  await page.keyboard.type("4711", { delay: 40 });
  await expect(prompt).toHaveText("Enter them again");
  await page.getByTestId("wizard-continue").click();
  await expect(prompt).toContainText("Enter the PIN once more to set it");
  await expect(page.locator("#setup-pin-0")).toBeFocused();
  await expect(page).toHaveURL(/\/setup\/pin$/);
  await shot(page, "pin-once");
  const set = page.waitForResponse((r) => r.url().includes("/api/pin") && r.request().method() === "POST");
  await page.keyboard.type("4711", { delay: 40 });
  expect((await set).status()).toBe(200);
  await expect(page.getByTestId("setup-pin-saved")).toBeVisible();
  await page.getByTestId("wizard-continue").click();
  await expect(page).toHaveURL(/\/setup\/done$/, { timeout: 60_000 });

  // The end of the first run shows the code itself; opened again it does not.
  await expect(page.getByTestId("setup-join-code")).toHaveText(/^[A-Z0-9]{6}$/, { timeout: 60_000 });
  await shot(page, "done");
  await gotoAfterJoin(page, "/setup/done");
  await expect(page.getByRole("link", { name: "Find the family code" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("setup-join-code")).toHaveCount(0);
});

test("the wizard opened again: who is there is listed, half a location is said, and what was skipped stays on Home until hidden", async ({ page }) => {
  await gotoAfterJoin(page, "/setup/people");
  await page.getByRole("textbox", { name: "Name" }).fill("Mia");
  const created = page.waitForResponse((r) => r.url().includes("/rest/v1/people") && r.request().method() === "POST");
  await page.getByTestId("wizard-continue").click();
  expect((await created).status()).toBe(201);
  await expect(page).toHaveURL(/\/setup\/calendar$/, { timeout: 60_000 });
  await page.getByTestId("wizard-back").click();
  await expect(page.getByTestId("setup-people-already")).toContainText("Mia", { timeout: 60_000 });
  await expect(page.getByRole("textbox", { name: "Name" })).toHaveCount(0);
  await page.getByRole("button", { name: "Add another" }).click();
  await shot(page, "people-again");

  await gotoAfterJoin(page, "/setup/weather");
  await page.locator("#coordinates").click({ timeout: 60_000 });
  await page.locator("#lat-input").fill("45.76");
  await page.getByTestId("wizard-continue").click();
  await expect(page.getByRole("alert").filter({ hasText: "Enter both coordinates" })).toBeVisible();
  await expect(page).toHaveURL(/\/setup\/weather$/);
  await shot(page, "weather-half");

  const state = {
    setup_completed: true, checklist_open: true, has_family: true, has_holiday_region: true, has_people: true,
    has_calendar: false, has_home_assistant: false, has_weather_location: false, has_pin: false,
  };
  await page.route("**/api/setup/state?*", (r) => r.fulfill({ json: state }));
  await page.route("**/api/setup/complete", (r) => r.fulfill({ json: { ok: true } }));
  await gotoAfterJoin(page, "/");
  const hide = page.getByRole("button", { name: "Hide this list" });
  await expect(hide).toBeVisible({ timeout: 60_000 });
  await shot(page, "home-list");
  await hide.click();
  await expect(hide).toHaveCount(0, { timeout: 60_000 });
});

test("Settings stays open while it is used; a lock covers it and keeps what was typed", async ({ page }) => {
  const asked = await stubPin(page);
  await page.clock.install();
  await gotoAfterJoin(page, "/settings/local-calendars");
  await expect(pinBoxes(page)).toHaveCount(4, { timeout: 60_000 });
  await typePin(page);
  const add = page.getByRole("button", { name: "Add calendar" }).first();
  await add.click({ timeout: 30_000 });
  const name = page.getByRole("dialog").getByRole("textbox").first();
  await name.fill("Swimming");

  // Twenty-four minutes of use, well past the ten the unlock lasts untouched.
  for (let i = 0; i < 3; i++) {
    await page.clock.fastForward("08:00");
    await name.press("End");
    await page.clock.runFor(31_000);
    await expect(page.getByTestId("pin-cover")).toHaveCount(0);
  }
  expect(asked.renew).toBeGreaterThanOrEqual(3);
  expect(asked.verify).toBe(1);

  // Nobody there: it locks, over the open dialog.
  const renewed = asked.renew;
  await page.clock.fastForward("10:01");
  await page.clock.runFor(31_000);
  const cover = page.getByTestId("pin-cover");
  await expect(cover).toBeVisible();
  await expect(cover.getByRole("heading", { name: "Enter PIN" })).toBeVisible();
  await expect(page.locator("#main-content")).not.toBeVisible();
  // Nothing under it can be reached: not by a tap, not by the keyboard.
  const box = (await cover.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.width).toBeGreaterThanOrEqual(view.width - 20);
  expect(box.height).toBe(view.height);
  await page.keyboard.press("Escape");
  await expect(cover).toBeVisible();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    expect(await cover.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  // Touching a locked screen does not renew anything.
  expect(asked.renew).toBe(renewed);

  await pinBoxes(page).first().focus();
  await typePin(page);
  await expect(cover).toHaveCount(0);
  await expect(name).toHaveValue("Swimming");
  await expect(name).toBeFocused();
  await name.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(add).toBeVisible();
});

test("the server asking for the PIN again covers the page as well", async ({ page }) => {
  await stubPin(page);
  await gotoAfterJoin(page, "/settings/local-calendars");
  await expect(pinBoxes(page)).toHaveCount(4, { timeout: 60_000 });
  await typePin(page);
  await page.getByRole("button", { name: "Add calendar" }).first().click({ timeout: 30_000 });
  const name = page.getByRole("dialog").getByRole("textbox").first();
  await name.fill("Swimming");
  // relockSettings (lib/pin-session.ts), as after a 403 pin_required.
  await page.evaluate(() => {
    sessionStorage.removeItem("tiedenwerk_settings_unlock");
    window.dispatchEvent(new Event("tiedenwerk:settings-relock"));
  });
  const cover = page.getByTestId("pin-cover");
  await expect(cover).toBeVisible();
  await expect.poll(() => cover.locator(":scope > div > div").last().evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
  await shot(page, "cover");
  await pinBoxes(page).first().focus();
  await typePin(page);
  await expect(cover).toHaveCount(0);
  await expect(name).toHaveValue("Swimming");
});

test("a PIN that could not be checked: said aloud, and back in the first box", async ({ page }) => {
  const asked = await stubPin(page);
  asked.answer = { status: 429, json: { error: "rate_limited" } };
  await gotoAfterJoin(page, "/settings/local-calendars");
  await expect(pinBoxes(page)).toHaveCount(4, { timeout: 60_000 });
  for (const status of [429, 500]) {
    // The hourly limit: how long it still holds, not "a minute".
    asked.answer = { status, json: { error: "no" }, headers: status === 429 ? { "retry-after": "2340" } : {} };
    await typePin(page);
    await expect(page.getByRole("alert").filter({ hasText: status === 429 ? "Too many wrong tries. Try again in 39 minutes." : "Couldn't check the PIN" })).toBeVisible();
    await expect(pinBoxes(page).first()).toBeFocused();
  }
});

test("Add person is empty after Edit person was closed with Esc or X", async ({ page }) => {
  await gotoAfterJoin(page, "/settings/people");
  const add = page.getByRole("button", { name: "Add", exact: false }).first();
  await expect(add).toBeVisible({ timeout: 60_000 });
  await add.click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#name").fill("Mia");
  await dialog.locator('input[type="date"]').fill("2019-05-04");
  await dialog.getByRole("switch").click();
  await dialog.getByRole("button").filter({ hasText: /^Add/ }).last().click();
  await expect(dialog).toHaveCount(0);

  for (const how of ["Escape", "X"]) {
    await page.getByRole("button", { name: /Edit.*Mia/ }).click();
    await expect(dialog.locator("#edit-name")).toHaveValue("Mia");
    if (how === "Escape") await page.keyboard.press("Escape");
    else await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
    await add.click();
    await expect(dialog.locator("#name"), how).toHaveValue("");
    await expect(dialog.locator('input[type="date"]'), how).toHaveValue("");
    await expect(dialog.getByRole("switch"), how).not.toBeChecked();
    // Left half filled in the same way: the next one starts empty again.
    await dialog.locator("#name").fill("half");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
  await add.click();
  await expect(dialog.locator("#name")).toHaveValue("");
});

test("a dialog opened from state gives the focus back to its button", async ({ page }) => {
  await gotoAfterJoin(page, "/settings/local-calendars");
  const add = page.getByRole("button", { name: "Add calendar" }).first();
  await expect(add).toBeVisible({ timeout: 60_000 });
  for (const how of ["Escape", "Cancel", "Close"]) {
    await add.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    if (how === "Escape") await page.keyboard.press("Escape");
    else await dialog.getByRole("button", { name: how }).click();
    await expect(dialog).toHaveCount(0);
    await expect(add, how).toBeFocused();
  }
});

test("Google in the wizard: goes out from the step, and its calendars are ticked there", async ({ page }) => {
  let connected = false;
  let enabled: string[] = [];
  let synced = 0;
  await page.route("**/api/google/configured", (r) =>
    r.fulfill({ json: { configured: true, redirectUri: "https://home.example/api/google/callback", redirectFixed: false, redirectAccepted: true } }),
  );
  await page.route(/\/api\/settings\?.*key=google_calendar/, (r) =>
    r.fulfill({ json: { value: connected ? { access_token: "x", auto_sync: true, enabled_calendars: enabled } : null } }),
  );
  await page.route(/\/api\/google\/calendars/, (r) => {
    if (r.request().method() === "POST") {
      enabled = r.request().postDataJSON().enabled_calendars;
      return r.fulfill({ json: { success: true } });
    }
    return r.fulfill({ json: { calendars: [
      { id: "fam", name: "Family", color: "#3b82f6", primary: true, accessRole: "owner" },
      { id: "work", name: "Work", color: "#ef4444", primary: false, accessRole: "owner" },
    ] } });
  });
  await page.route("**/api/google/sync", (r) => {
    synced++;
    return r.fulfill({ json: { synced: 0, created: 0, updated: 0, deleted: 0, message: "" } });
  });
  // Google's pages, and the callback's way back (google-return.spec.ts has the routes).
  let start = "";
  await page.route("**/api/google/auth?*", (r) => {
    start = r.request().url();
    connected = true;
    // By script: WebKit cannot fulfil a route with a redirect.
    return r.fulfill({ contentType: "text/html", body: '<script>location.replace("/setup/calendar?success=true")</script>' });
  });

  await gotoAfterJoin(page, "/setup/calendar");
  const google = page.getByTestId("setup-google");
  await expect(google).toBeVisible({ timeout: 60_000 });
  await page.locator("#setup-cal-name").fill("School");
  await page.locator("#setup-cal-url").fill("https://school.example/feed.ics");
  await expect(page.getByTestId("google-redirect-uri")).toBeVisible();
  await shot(page, "google-before");
  await google.getByRole("button", { name: "Connect" }).click();

  const list = page.getByTestId("setup-google-calendars");
  await expect(list).toBeVisible({ timeout: 60_000 });
  expect(new URL(start).searchParams.get("from")).toBe("setup");
  await expect(page).toHaveURL(/\/setup\/calendar$/);
  await expect(page.locator("#setup-cal-name")).toHaveValue("School");
  await expect(page.locator("#setup-cal-url")).toHaveValue("https://school.example/feed.ics");
  await list.getByRole("switch", { name: "Family" }).click();
  await expect.poll(() => enabled).toEqual(["fam"]);
  await expect(list.getByRole("switch", { name: "Family" })).toBeChecked();
  await shot(page, "google-after");
  await page.getByTestId("wizard-skip").click();
  await expect(page).toHaveURL(/\/setup\/homeassistant$/, { timeout: 60_000 });
  await expect.poll(() => synced).toBe(1);
});

test("Google in the wizard of a family with a PIN: asked for there, then the connection goes on", async ({ page }) => {
  const asked = await stubPin(page);
  await page.route("**/api/google/configured", (r) =>
    r.fulfill({ json: { configured: true, redirectUri: "https://home.example/api/google/callback", redirectFixed: false, redirectAccepted: true } }),
  );
  let starts = 0;
  await page.route("**/api/google/auth?*", (r) => {
    starts++;
    const answer = asked.verify === 0 ? "error=pin_required" : "error=access_denied";
    return r.fulfill({ contentType: "text/html", body: `<script>location.replace("/setup/calendar?${answer}")</script>` });
  });

  await gotoAfterJoin(page, "/setup/calendar");
  await expect(page.getByTestId("setup-google")).toBeVisible({ timeout: 60_000 });
  await page.locator("#setup-cal-name").fill("School");
  await page.getByTestId("setup-google").getByRole("button", { name: "Connect" }).click();

  await expect(page.getByRole("dialog")).toBeVisible({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/setup\/calendar$/);
  await shot(page, "google-pin");
  await pinBoxes(page).first().focus();
  await typePin(page);
  await expect.poll(() => starts, { timeout: 60_000 }).toBe(2);
  expect(asked.verify).toBe(1);
  await expect(page.locator("#setup-cal-name")).toHaveValue("School", { timeout: 60_000 });
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("joining: the wall screen is chosen there, and the focus stays in the form", async ({ browser, page }) => {
  const context = await browser.newContext({ serviceWorkers: "block", locale: "en-US", baseURL: new URL(page.url()).origin });
  const visitor = await context.newPage();
  try {
    await visitor.route("**/api/demo", (r) => r.fulfill({ json: { code: null } }));
    await visitor.route("**/api/setup/status", (r) => r.fulfill({ json: { hasFamilies: true, newFamiliesAllowed: true } }));
    let sent: Record<string, unknown> = {};
    await visitor.route("**/api/session/join", (r) => {
      sent = r.request().postDataJSON();
      return r.fulfill({ status: 401, json: { error: "invalid join code" } });
    });
    await visitor.goto("/join", { waitUntil: "domcontentloaded" });
    await visitor.getByRole("button", { name: "Join with a code" }).click({ timeout: 60_000 });
    await expect(visitor.locator("#join-code")).toBeFocused();
    await visitor.keyboard.type("ABC234", { delay: 40 });
    const wall = visitor.getByRole("switch", { name: "This is the wall screen" });
    await expect(wall).not.toBeChecked();
    await wall.click();
    await shot(visitor, "join");
    await visitor.locator('form button[type="submit"]').click();
    await expect(visitor.locator("#join-code-error")).toBeVisible();
    expect(sent).toMatchObject({ joinCode: "ABC234", wallScreen: true });
    await expect(visitor.locator("#join-code")).toBeFocused();
    await visitor.getByRole("button", { name: /^Create/ }).first().click();
    await shot(visitor, "create");
  } finally {
    await context.close();
  }
});

test("Settings → Devices says what a wall screen is", async ({ page }) => {
  await gotoAfterJoin(page, "/settings/devices");
  const wall = page.getByRole("switch", { name: /^Wall screen:/ });
  await expect(wall).toBeVisible({ timeout: 60_000 });
  await expect(wall).toHaveAccessibleDescription(/goes back to Home by itself/);
  await expect(page.getByText(/^A wall screen goes back to Home by itself/)).toBeVisible();
  await shot(page, "devices");
});
