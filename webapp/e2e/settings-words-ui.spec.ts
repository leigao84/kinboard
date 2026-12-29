import { expect, test, type Page } from "@playwright/test";
import de from "../messages/de.json";
import { INTEGRATION_SCOPES } from "../src/lib/integration-auth";
import { PERSON_COLORS } from "../src/lib/person-color";
import { establishSession } from "./session";

/**
 * Settings says what a choice means (#914): a person's own colour is among
 * the ones offered, a new join code's durations are named as such, the line
 * under a page's title is readable on a phone, and a program's permissions
 * are described in words. Answers are stubbed; nothing is saved.
 * SETTINGS_WORDS_SHOTS=<dir> saves a screenshot of each state.
 */
const code = process.env.FAMILY_CODE;
const SHOTS = process.env.SETTINGS_WORDS_SHOTS;
test.skip(!code, "Needs a family session");
test.use({ serviceWorkers: "block", locale: "de-DE", viewport: { width: 390, height: 844 } });
test.describe.configure({ timeout: 120_000 });

const LILAC = PERSON_COLORS.find((c) => c.key === "lilac")!.hex;
const OUTSIDE = "#3b82f6";

/** Goes to a page; the app's own navigation after a load can interrupt it in WebKit. */
async function open(page: Page, url: string) {
  await establishSession(page, code!, "claude-settings-words");
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "de", url: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000" }]);
  for (let attempt = 0; ; attempt++) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      return;
    } catch (err) {
      if (attempt >= 4 || !/interrupted by another navigation/i.test(String(err))) throw err;
      await page.waitForLoadState("domcontentloaded").catch(() => undefined);
    }
  }
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png` });
  await page.setViewportSize({ width: 1080, height: 1920 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}-wall.png` });
  await page.setViewportSize({ width: 390, height: 844 });
}

const person = (id: string, name: string, color: string) => ({
  id, name, color, family_id: "stub", avatar_url: null, is_child: false, birth_date: null,
  created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
});

test("editing a person shows their colour as the chosen one, one from outside the palette included", async ({ page }) => {
  let hits = 0;
  await page.route("**/rest/v1/people*", (route) => {
    if (route.request().method() !== "GET") return route.abort();
    hits++;
    return route.fulfill({ json: [person("p1", "Mia", LILAC.toLowerCase()), person("p2", "Tom", OUTSIDE)] });
  });
  await open(page, "/settings/people");
  const dialog = page.getByRole("dialog");
  const colours = dialog.getByRole("radiogroup", { name: de.personColor.legend }).getByRole("radio");

  await page.getByRole("button", { name: /Mia.*bearbeiten|bearbeiten.*Mia/i }).click();
  await expect(colours).toHaveCount(PERSON_COLORS.length);
  await expect(dialog.getByRole("radio", { checked: true })).toHaveAccessibleName(de.personColor.lilac);
  await shot(page, "person-palette");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await page.getByRole("button", { name: /Tom.*bearbeiten|bearbeiten.*Tom/i }).click();
  const own = dialog.getByRole("radio", { name: de.personColor.custom });
  await expect(own).toBeChecked();
  await expect(colours).toHaveCount(PERSON_COLORS.length + 1);
  // Trying another colour can be undone.
  await dialog.getByRole("radio", { name: de.personColor.teal }).click();
  await expect(own).not.toBeChecked();
  await own.click();
  await expect(own).toBeChecked();
  // The ring that marks it is there straight after the tap, not only once focus moves on.
  await expect.poll(() => own.evaluate((el) => getComputedStyle(el).boxShadow)).toMatch(/rgb\(59, 130, 246\) 0px 0px 0px 4px/);
  await shot(page, "person-own-colour");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // A new person is offered the next palette colour, not one of the first two.
  await page.getByRole("button", { name: de.settings.people.addButton }).click();
  await expect(colours).toHaveCount(PERSON_COLORS.length);
  await expect(dialog.getByRole("radio", { checked: true })).toHaveAccessibleName(de.personColor[PERSON_COLORS[2].key as "citron"]);
  expect(hits).toBeGreaterThan(0);
});

test("a new join code asks how long it should be valid", async ({ page }) => {
  await open(page, "/settings#family");
  const opener = page.getByRole("button", { name: de.settings.regenerateCode });
  await expect(opener).toBeVisible({ timeout: 60_000 });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: de.settings.regenerateCode });
  await expect(dialog.getByText(de.settings.ttlQuestion)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Läuft nicht ab", exact: true })).toBeVisible();
  await shot(page, "join-code");
});

for (const [path, subtitle] of [
  ["layouts", de.settings.layouts.subtitle],
  ["task-log", de.settings.taskLog.subtitle],
  ["caldav", de.settings.caldav.subtitle],
  ["people", undefined],
] as const) {
  test(`${path}: the line under the title is not cut off on a phone`, async ({ page }) => {
    await open(page, `/settings/${path}`);
    const line = page.locator("main h1 + div").first();
    if (subtitle) await expect(line).toHaveText(subtitle, { timeout: 60_000 });
    else await expect(line).toHaveText(/\d/, { timeout: 60_000 });
    const box = await line.evaluate((el) => ({ over: el.scrollWidth - el.clientWidth, right: el.getBoundingClientRect().right }));
    expect(box.over).toBeLessThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await shot(page, `subtitle-${path}`);
  });
}

test("a token's permissions say what they allow, with the code beside it", async ({ page }) => {
  let hits = 0;
  await page.route("**/api/integration-tokens", (route) => {
    hits++;
    return route.fulfill({ json: { tokens: [], scopes: [...INTEGRATION_SCOPES, "made:up"] } });
  });
  await open(page, "/settings/integrations");
  const form = page.locator("#create-token");
  const notes = form.getByRole("checkbox", { name: /notes:read/ });
  await expect(notes).toHaveAccessibleName(new RegExp(de.oauthConsent.scope_notes_read), { timeout: 60_000 });
  await expect(form.getByText(de.oauthConsent.scope_home_control)).toBeVisible();
  // Books without a parent's approval, unlike pocket_money:write above it.
  await expect(form.getByRole("checkbox", { name: /pocket_money:manage/ })).toHaveAccessibleName(/ohne dass ein Elternteil/);
  // One this version has no words for keeps its code, and nothing looks like a missing text.
  await expect(form.getByRole("checkbox", { name: "made:up", exact: true })).toBeVisible();
  await expect(form.getByText("oauthConsent.")).toHaveCount(0);
  await form.getByText(de.oauthConsent.scope_notes_read).click();
  await expect(notes).toBeChecked();
  expect(hits).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await form.scrollIntoViewIfNeeded();
  await shot(page, "permissions");
});
