import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createOwnFamily, deleteOwnFamilies } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * Settings → Widgets → Waste collection: an entry of the waste calendar that
 * names no bin is listed with the word that is missing, one tap gives it to a
 * bin, and Home shows the bin (#799). In a family of the spec's own.
 */
test.skip(!process.env.FAMILY_CODE, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial", timeout: 120_000 });
test.use({ serviceWorkers: "block", locale: process.env.SHOTS ? "de-DE" : "en-GB" });

const DEVICE = "claude-waste-words";
let prefix = "";
let joinCode = "";
let familyId = "";
const sql = (text: string) =>
  execFileSync("docker", ["exec", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1", "-c", text], { encoding: "utf8" }).trim();

test.beforeAll(({}, testInfo) => {
  prefix = `e2e-waste-words-${testInfo.project.name}-`;
  ({ joinCode, id: familyId } = createOwnFamily(prefix));
  sql(`INSERT INTO calendars (family_id, name, is_waste_collection) VALUES ('${familyId}', 'Abfuhr', true);
    INSERT INTO settings (family_id, key, value) VALUES
      ('${familyId}', 'widget_visibility', '{"wasteCollection": true}'), ('${familyId}', 'day_card', '{"show": false}')
      ${process.env.SHOTS ? `, ('${familyId}', 'locale', '"de"')` : ""};
    INSERT INTO events (calendar_id, title, all_day, start_at, end_at)
      SELECT c.id, e.title, true, date_trunc('day', now()) + make_interval(days => e.d, hours => 12), date_trunc('day', now()) + make_interval(days => e.d, hours => 12)
        FROM calendars c, (VALUES ('Restmüll', 2), ('LVP Tour 4', 3), ('Papier und Sperrmüll', 9), ('LVP Tour 4', 17)) e(title, d)
       WHERE c.family_id = '${familyId}';`);
});
test.afterAll(({}, testInfo) => {
  const device = `${DEVICE}-${testInfo.project.name}`;
  sql(`DELETE FROM devices WHERE hardware_id LIKE 'e2e-${device}%' OR hardware_id LIKE '${device}%'`);
  if (prefix) deleteOwnFamilies(prefix);
});

const go = (page: Page, path: string) => expect(() => page.goto(path, { waitUntil: "domcontentloaded" })).toPass({ timeout: 60_000 });
const stored = () => JSON.parse(sql(`SELECT coalesce((SELECT value FROM settings WHERE family_id = '${familyId}' AND key = 'waste_words'), 'null')`));

async function shots(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  for (const [width, height] of [[390, 844], [1080, 1920], [1920, 1080]]) {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), colorScheme === "dark");
      await page.setViewportSize({ width, height });
      await page.getByTestId("waste-words").evaluate((el) => el.scrollIntoView({ block: "center" })).catch(() => {});
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}-${width}-${colorScheme}.png` });
    }
  }
}

test("a missing word is listed, and one tap gives it to a bin on every screen", async ({ page }, testInfo) => {
  test.skip(!!process.env.SHOTS, "pictures only");
  await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
  await go(page, "/");
  await expect(page.getByText("LVP Tour 4").first()).toBeVisible({ timeout: 60_000 });

  await go(page, "/settings/widgets");
  const editor = page.getByTestId("waste-words");
  const unknown = editor.getByTestId("waste-unknown");
  await expect(unknown.getByRole("listitem")).toHaveCount(2, { timeout: 60_000 });
  await unknown.getByRole("group", { name: "“LVP” belongs to:" }).getByRole("button", { name: "Recyclables" }).click();
  await expect(unknown.getByRole("listitem")).toHaveCount(1);
  await expect(unknown).toContainText("Sperrmüll");
  await expect.poll(stored).toEqual({ recyclable: ["LVP"] });

  // By hand, and taken away again.
  await editor.getByRole("textbox").fill("Windel");
  await editor.getByRole("button", { name: "Add", exact: true }).click();
  await expect(editor.getByRole("button", { name: "Remove “Windel”" })).toBeVisible();
  await expect.poll(stored).toEqual({ recyclable: ["LVP"], rest: ["Windel"] });
  await editor.getByRole("button", { name: "Remove “Windel”" }).click();
  await expect.poll(stored).toEqual({ recyclable: ["LVP"] });

  const refused = await page.request.put("/api/settings", { data: { family_id: familyId, key: "waste_words", value: { glass: ["Glas"] } } });
  expect(refused.status()).toBe(400);

  for (const width of [390, 1080]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  }
  await go(page, "/");
  await expect(page.getByText("Recyclables").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("LVP Tour 4")).toHaveCount(0);
});

test("pictures", async ({ page }, testInfo) => {
  test.skip(!process.env.SHOTS, "set SHOTS to a folder");
  await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
  await go(page, "/settings/widgets");
  await expect(page.getByTestId("waste-unknown").getByRole("listitem")).toHaveCount(2, { timeout: 60_000 });
  await page.waitForTimeout(4000);
  await shots(page, "words-before");
  await page.getByRole("group", { name: "„LVP“ gehört zu:" }).getByRole("button", { name: "Wertstoffe" }).click();
  await expect(page.getByTestId("waste-unknown").getByRole("listitem")).toHaveCount(1);
  await page.waitForTimeout(5000);
  await shots(page, "words-after");
});
