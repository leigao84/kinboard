import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * The redesigned birthdays page (/birthdays) against a live stack, in a
 * family of its own (`claude-bdays`), removed afterwards:
 *
 *   - one list in date order: last week's birthday is last, not first under
 *     "Weitere";
 *   - a family member's birth date shows without an entry of its own, and a
 *     member with an entry for the same birthday shows once;
 *   - every birthday opens a sheet; an entered one can be edited and deleted
 *     there (today's had no delete anywhere), a member's leads to Settings;
 *   - Add after closing an edit with Esc starts empty (it was filled with the
 *     edited birthday, and saving made a duplicate);
 *   - a two-digit year is refused at the field, not by the database;
 *   - the calendar shows birthdays behind its "Geburtstage" chip;
 *   - an entry folded into a member stays in reach: its reminder shows and
 *     can be switched off, and "Eigenen Eintrag entfernen" deletes only it,
 *     with undo;
 *   - a member gets gift ideas: the first creates a linked row without a
 *     year and without a reminder, and the row says "1 Idee";
 *   - a birth this year keeps its year in the form;
 *   - the calendar's ?open= goes from the address once the sheet closes.
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");
test.use({ serviceWorkers: "block" });

const ID = (n: string) => `c1a0de00-b0d0-4000-8000-00000000${n}`;
const FAMILY = ID("f001");
const JOIN_CODE = "CLAUDEBDAYS";
const DEVICE = "claude-bdays";
const MIRA = ID("a001");
const KAT = ID("a002");
const BABY = ID("b001");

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

/**
 * The family's today, as the page counts it. Postgres' current_date is UTC's:
 * between midnight in Berlin and midnight UTC that is yesterday, and the
 * birthday meant for today showed as one that has passed.
 */
const TODAY = `public.family_today('${FAMILY}')`;

test.beforeAll(() => {
  purge();
  psql(`INSERT INTO families (id, name, join_code, setup_completed) VALUES ('${FAMILY}', 'claude-bdays', '${JOIN_CODE}', true);
    INSERT INTO settings (family_id, key, value) VALUES ('${FAMILY}', 'locale', '"de"');
    INSERT INTO settings (family_id, key, value) VALUES ('${FAMILY}', 'festivals', '{"enabled": false, "chosen": null}'::jsonb);
    INSERT INTO people (id, family_id, name, color, birth_date) VALUES
      ('${MIRA}', '${FAMILY}', 'claude-Mira', '#16a34a', (${TODAY} - interval '8 years')::date),
      ('${KAT}', '${FAMILY}', 'claude-Kat', '#e11d48', (${TODAY} + 5 - interval '30 years')::date);
    INSERT INTO birthdays (family_id, name, date, person_id) VALUES
      ('${FAMILY}', 'claude-Mira', (${TODAY} - interval '8 years')::date, '${MIRA}'),
      ('${FAMILY}', 'claude-Karl', (${TODAY} - 4 - interval '40 years')::date, NULL),
      ('${FAMILY}', 'claude-Opa', (${TODAY} + 1 - interval '76 years')::date, NULL);
    INSERT INTO birthdays (id, family_id, name, date, person_id) VALUES
      ('${BABY}', '${FAMILY}', 'claude-Baby', ${TODAY}, NULL);`);
});
test.afterAll(purge);

async function openPage(page: Page, path: string) {
  await establishSession(page, JOIN_CODE, `${DEVICE}-${test.info().project.name}`);
  // The screen's language is the device's choice (the NEXT_LOCALE cookie),
  // not the family's; the assertions read German.
  const base = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "de", url: base }]);
  await page.goto(path, { waitUntil: "domcontentloaded" });
  // The app replaces the URL once after a load (CLAUDE.md); WebKit collides with it.
  await page.waitForTimeout(2_500);
}

test.describe("/birthdays", () => {
  test("one list in date order, members' birthdays in it once", async ({ page }) => {
    test.setTimeout(120_000);
    await openPage(page, "/birthdays");
    const rows = page.locator("[data-birthday-row]");
    await expect(rows.first()).toBeVisible({ timeout: 60_000 });
    const names = await rows.evaluateAll((els) => els.map((e) => e.querySelector("p")?.textContent?.trim()));
    // Baby, born today, has her first birthday in a year: last, after Karl.
    expect(names).toEqual(["claude-Mira", "claude-Opa", "claude-Kat", "claude-Karl", "claude-Baby"]);
    // Mira's entry and her member date are one birthday, the member's.
    await expect(page.locator(`[data-birthday-row="person:${MIRA}"]`)).toContainText("wird heute 8");
    await expect(page.locator('[data-section="soon"]')).toContainText("Morgen");
    await expect(page.locator(`[data-birthday-row="person:${KAT}"]`)).toContainText("Familienmitglied");
    await expect(page.locator('[data-section="later"]')).toContainText("claude-Karl");
  });

  test("a member's sheet leads to Settings and has no delete of the member; an entered one has both", async ({ page }) => {
    test.setTimeout(120_000);
    await openPage(page, "/birthdays");
    await page.locator(`[data-birthday-row="person:${KAT}"]`).click({ timeout: 60_000 });
    const sheet = page.getByTestId("birthday-sheet");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId("birthday-member-note")).toBeVisible();
    await expect(sheet.getByTestId("birthday-sheet-delete")).toHaveCount(0);
    await expect(sheet.getByTestId("birthday-sheet-remove-own")).toHaveCount(0);
    await expect(sheet.getByRole("link", { name: "In den Einstellungen bearbeiten" })).toHaveAttribute("href", `/settings/people#person-${KAT}`);
    await page.keyboard.press("Escape");
    await page.locator("[data-birthday-row]", { hasText: "claude-Karl" }).click();
    await expect(sheet.getByTestId("birthday-sheet-delete")).toBeVisible();
    await expect(sheet.getByTestId("birthday-sheet-edit")).toBeVisible();
  });

  test("Add after an edit closed with Esc starts empty", async ({ page }) => {
    test.setTimeout(120_000);
    await openPage(page, "/birthdays");
    await page.locator("[data-birthday-row]", { hasText: "claude-Opa" }).click({ timeout: 60_000 });
    await page.getByTestId("birthday-sheet-edit").click();
    const form = page.getByTestId("birthday-form");
    await expect(form.getByLabel("Name")).toHaveValue("claude-Opa");
    await page.keyboard.press("Escape");
    // Back on Opa's sheet; close that too.
    await expect(page.getByTestId("birthday-sheet")).toBeVisible();
    // Until the form's exit animation ends it is still the top layer and
    // would take the next Escape.
    await expect(form).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("birthday-sheet")).toHaveCount(0);
    await page.getByRole("button", { name: "Neuer Geburtstag" }).filter({ visible: true }).first().click();
    await expect(form.getByLabel("Name")).toHaveValue("");
    await expect(form.getByLabel("Tag", { exact: true })).toHaveValue("");
  });

  test("a reminder ahead can come with one on the day; on the day alone needs no second", async ({ page }) => {
    test.setTimeout(120_000);
    await openPage(page, "/birthdays");
    const stored = () => psql(`SELECT notify_days_before || ' ' || notify_on_day FROM birthdays WHERE family_id = '${FAMILY}' AND name = 'claude-Karl'`);
    await page.locator("[data-birthday-row]", { hasText: "claude-Karl" }).click({ timeout: 60_000 });
    await page.getByTestId("birthday-sheet-edit").click();
    const onDay = page.getByTestId("birthday-remind-on-day");
    await expect(onDay).not.toBeChecked();
    // A hidden input under its box; the label is what a finger taps.
    await page.getByText("Auch am Tag selbst").click();
    await expect(onDay).toBeChecked();
    await page.getByTestId("birthday-save").click();
    await expect(page.getByTestId("birthday-sheet-remind")).toHaveText("1 Woche vorherAuch am Tag selbst", { timeout: 20_000 });
    expect(stored()).toBe("7 true");

    await page.getByTestId("birthday-sheet-edit").click();
    await expect(onDay).toBeChecked();
    await page.getByTestId("birthday-remind").click();
    await page.getByRole("option", { name: "Am Tag selbst" }).click();
    await expect(onDay).toHaveCount(0);
    await page.getByTestId("birthday-save").click();
    await expect(page.getByTestId("birthday-sheet-remind")).toHaveText("Am Tag selbst", { timeout: 20_000 });
    expect(stored()).toBe("0 false");
    // As it was before: the next test reads this row as one from before the change.
    psql(`UPDATE birthdays SET notify_days_before = 7, notify_on_day = false WHERE family_id = '${FAMILY}' AND name = 'claude-Karl'`);
  });

  test("a two-digit year is refused at the field and nothing is saved", async ({ page }) => {
    test.setTimeout(120_000);
    await openPage(page, "/birthdays");
    await expect(page.locator("[data-birthday-row]").first()).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Neuer Geburtstag" }).filter({ visible: true }).first().click();
    const form = page.getByTestId("birthday-form");
    await form.getByLabel("Name").fill("claude-Neu");
    await form.getByLabel("Tag", { exact: true }).fill("15");
    await form.getByLabel("Jahr (optional)").fill("85");
    await page.getByTestId("birthday-save").click();
    await expect(form.getByText("Bitte das Jahr vierstellig eingeben")).toBeVisible();
    // No month chosen either: said, not swallowed.
    await expect(form.getByText("Bitte den Monat wählen.")).toBeVisible();
    await expect(form.getByLabel("Jahr (optional)")).toHaveAttribute("aria-invalid", "true");
    expect(psql(`SELECT count(*) FROM birthdays WHERE family_id = '${FAMILY}' AND name = 'claude-Neu'`)).toBe("0");
  });

  test("a new birthday reminds on the day too; one from before stays as it was", async ({ page }) => {
    test.setTimeout(120_000);
    await openPage(page, "/birthdays");
    await page.locator("[data-birthday-row]", { hasText: "claude-Karl" }).click({ timeout: 60_000 });
    await page.getByTestId("birthday-sheet-edit").click();
    await expect(page.getByTestId("birthday-remind-on-day")).not.toBeChecked();
    await page.goto("/birthdays", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2_500);
    await page.getByRole("button", { name: "Neuer Geburtstag" }).filter({ visible: true }).first().click({ timeout: 60_000 });
    const form = page.getByTestId("birthday-form");
    await expect(form.getByTestId("birthday-remind-on-day")).toBeChecked();
    await form.getByLabel("Name").fill("claude-Neu");
    await form.getByLabel("Tag", { exact: true }).fill("15");
    await form.getByLabel("Monat").click();
    await page.getByRole("option", { name: "März" }).click();
    await page.getByTestId("birthday-save").click();
    await expect.poll(() => psql(`SELECT notify_on_day FROM birthdays WHERE family_id = '${FAMILY}' AND name = 'claude-Neu'`)).toBe("t");
    psql(`DELETE FROM birthdays WHERE family_id = '${FAMILY}' AND name = 'claude-Neu'`);
  });
});

test("the calendar shows birthdays behind its Geburtstage chip", async ({ page }) => {
  test.setTimeout(120_000);
  await openPage(page, "/calendar");
  const mira = page.getByText("claude-Mira wird 8").first();
  await expect(mira).toBeVisible({ timeout: 60_000 });
  const chip = page.getByRole("button", { name: "Geburtstage" });
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("claude-Mira wird 8")).toHaveCount(0);
  // Kept for the family, as the calendar's other display switches are.
  await expect
    .poll(() => psql(`SELECT value->>'showBirthdays' FROM settings WHERE family_id = '${FAMILY}' AND key = 'calendar_display'`))
    .toBe("false");
  await chip.click();
  await expect(page.getByText("claude-Mira wird 8").first()).toBeVisible();
});

test.describe("a family member's own entry and gift ideas", () => {
  test.describe.configure({ mode: "serial" });

  test("the entry folded into a member shows its reminder, can switch it off, and can be removed alone, with undo", async ({ page }) => {
    test.setTimeout(150_000);
    await openPage(page, "/birthdays");
    await page.locator(`[data-birthday-row="person:${MIRA}"]`).click({ timeout: 60_000 });
    const sheet = page.getByTestId("birthday-sheet");
    // The typed-in entry's reminder (the column's 7 days) is visible, not firing unseen.
    await expect(sheet.getByTestId("birthday-sheet-remind")).toHaveText("1 Woche vorher");
    await expect(sheet.getByTestId("birthday-member-settings")).toHaveAttribute("href", `/settings/people#person-${MIRA}`);
    await expect(sheet.getByTestId("birthday-sheet-delete")).toHaveCount(0);

    await sheet.getByTestId("birthday-sheet-edit-own").click();
    const form = page.getByTestId("birthday-form");
    // Only what is the entry's own: no name or date (those are the member's, in Settings).
    await expect(form.getByLabel("Name")).toHaveCount(0);
    await expect(form.getByLabel("Tag", { exact: true })).toHaveCount(0);
    await form.getByTestId("birthday-remind").click();
    await page.getByRole("option", { name: "Keine Erinnerung" }).click();
    await page.getByTestId("birthday-save").click();
    await expect(sheet.getByTestId("birthday-sheet-remind")).toHaveText("Keine Erinnerung", { timeout: 20_000 });
    await expect
      .poll(() => psql(`SELECT notify_days_before FROM birthdays WHERE family_id = '${FAMILY}' AND person_id = '${MIRA}' AND deleted_at IS NULL`))
      .toBe("-1");

    await sheet.getByTestId("birthday-sheet-remove-own").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Löschen" }).click();
    // The sheet closes (it is modal; Undo is in the toast, which shows once
    // the entry is deleted). Only the entry went; Mira, the member, stays.
    await expect(sheet).toHaveCount(0);
    const undo = page.getByRole("button", { name: "Rückgängig" });
    await expect(undo).toBeVisible();
    expect(psql(`SELECT count(*) FROM birthdays WHERE family_id = '${FAMILY}' AND person_id = '${MIRA}' AND deleted_at IS NULL`)).toBe("0");
    const mira = page.locator(`[data-birthday-row="person:${MIRA}"]`);
    await expect(mira).toBeVisible();
    await undo.click();
    // The restore route may be compiled on first use by a dev server.
    await expect
      .poll(() => psql(`SELECT count(*) FROM birthdays WHERE family_id = '${FAMILY}' AND person_id = '${MIRA}' AND deleted_at IS NULL`), { timeout: 30_000 })
      .toBe("1");
    await mira.click();
    await expect(sheet.getByTestId("birthday-sheet-remind")).toHaveText("Keine Erinnerung");
  });

  test("a member without an entry gets gift ideas: the first makes a linked row without a year or a reminder", async ({ page }) => {
    test.setTimeout(150_000);
    await openPage(page, "/birthdays");
    const row = page.locator(`[data-birthday-row="person:${KAT}"]`);
    await row.click({ timeout: 60_000 });
    const sheet = page.getByTestId("birthday-sheet");
    await expect(sheet.getByText("Noch keine Ideen")).toBeVisible();
    await sheet.getByLabel("Idee hinzufügen…").fill("claude-Lego");
    await sheet.getByRole("button", { name: "Idee hinzufügen" }).click();
    await expect(sheet.getByText("claude-Lego")).toBeVisible();
    expect(psql(`SELECT to_char(date, 'YYYY') || ' ' || notify_days_before || ' ' || year_known FROM birthdays
      WHERE family_id = '${FAMILY}' AND person_id = '${KAT}' AND deleted_at IS NULL`)).toBe("2400 -1 false");
    // Folded: Kat is still one row, the member's, now with her idea.
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-birthday-row]", { hasText: "claude-Kat" })).toHaveCount(1);
    await expect(row).toContainText("1 Idee");
    // A bought idea is no idea to find any more.
    await row.click();
    // The checkbox is a hidden input under its box; the label is what a finger taps.
    await sheet.locator("label", { hasText: "claude-Lego" }).click();
    await expect(sheet.getByRole("checkbox", { name: "claude-Lego" })).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(row).not.toContainText("Idee");
  });

  test("a birth this year keeps its year when edited", async ({ page }) => {
    test.setTimeout(120_000);
    await openPage(page, "/birthdays");
    await page.locator(`[data-birthday-row="birthday:${BABY}"]`).click({ timeout: 60_000 });
    await page.getByTestId("birthday-sheet-edit").click();
    const form = page.getByTestId("birthday-form");
    await expect(form.getByLabel("Jahr (optional)")).toHaveValue(String(new Date().getFullYear()));
    await expect(form.getByTestId("birthday-year-unknown")).not.toBeChecked();
  });

  test("the calendar's ?open= leaves the address when the sheet closes", async ({ page }) => {
    test.setTimeout(120_000);
    await openPage(page, `/birthdays?open=person:${KAT}`);
    const sheet = page.getByTestId("birthday-sheet");
    await expect(sheet).toBeVisible({ timeout: 60_000 });
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect.poll(() => new URL(page.url()).search).toBe("");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-birthday-row]").first()).toBeVisible({ timeout: 60_000 });
    await expect(sheet).toHaveCount(0);
  });
});
