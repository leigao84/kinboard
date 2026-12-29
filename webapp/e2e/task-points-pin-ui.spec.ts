import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createOwnFamily, deleteOwnFamilies } from "./helpers/own-family";
import { establishSession } from "./session";
import { dbContainer } from "./whole-database";

/**
 * A task with more points than the family's limit: the task sheet asks for the
 * settings PIN, for that one save, and the PIN opens nothing else. The rule is
 * the database's (task-points-limit-db.spec.ts). In a family of the spec's own.
 */
test.skip(!process.env.FAMILY_CODE, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.use({ serviceWorkers: "block", locale: "en-GB" });

const DEVICE = "claude-points-pin";
let prefix = "";
let joinCode = "";
let familyId = "";
const sql = (text: string) =>
  execFileSync("docker", ["exec", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1", "-c", text], { encoding: "utf8" }).trim();

test.beforeAll(({}, testInfo) => {
  prefix = `e2e-points-pin-${testInfo.project.name}-`;
  ({ joinCode, id: familyId } = createOwnFamily(prefix));
  sql(`INSERT INTO people (family_id, name, color, is_child) VALUES ('${familyId}', 'Mira', '#0ea5e9', true);
    INSERT INTO integration_secrets (family_id, key, value) VALUES ('${familyId}', 'settings_pin', '{"pin": "4711"}');`);
});
test.afterAll(({}, testInfo) => {
  const device = `${DEVICE}-${testInfo.project.name}`;
  sql(`DELETE FROM devices WHERE hardware_id LIKE 'e2e-${device}%' OR hardware_id LIKE '${device}%'`);
  if (prefix) deleteOwnFamilies(prefix);
});

const points = (title: string) => sql(`SELECT points FROM todos WHERE family_id = '${familyId}' AND title = '${title}'`);
const pinDialog = (page: Page) => page.getByRole("dialog", { name: "Enter PIN" });
const typePin = async (page: Page, pin: string) => {
  for (const digit of pin) await pinDialog(page).getByTestId("pin-pad").getByRole("button", { name: digit, exact: true }).click();
};
async function newTask(page: Page, title: string, count: number) {
  const sheet = page.getByTestId("todo-sheet");
  await page.getByRole("button", { name: /^(New task|Add task|New|Create new task)$/ }).filter({ visible: true }).first().click();
  await sheet.getByRole("textbox").first().fill(title);
  await sheet.getByRole("button", { name: "More" }).click();
  await sheet.getByLabel("Points on completion").fill(String(count));
  await sheet.getByRole("button", { name: "Create task" }).click();
  return sheet;
}

test("above the limit the task sheet asks for the PIN, each time and for that task only", async ({ page }, testInfo) => {
  await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
  await expect(() => page.goto("/todos", { waitUntil: "domcontentloaded" })).toPass({ timeout: 60_000 });
  // The app loads the page once more shortly after the first load, which would close the sheet.
  await page.waitForTimeout(5000);

  let sheet = await newTask(page, "Tidy up", 100);
  await expect(sheet).toHaveCount(0, { timeout: 30_000 });
  expect(points("Tidy up")).toBe("100");

  sheet = await newTask(page, "Paint the fence", 150);
  await expect(pinDialog(page)).toContainText("More than 100 points for one task", { timeout: 60_000 });
  if (process.env.SHOTS) await page.waitForTimeout(500).then(() => page.screenshot({ path: `${process.env.SHOTS}/${testInfo.project.name}-pin-asked.png` }));
  await typePin(page, "1234");
  await expect(pinDialog(page)).toContainText("Wrong PIN");
  await pinDialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(sheet, "the form is as it was").toBeVisible();
  await expect(sheet.getByLabel("Points on completion")).toHaveValue("150");
  expect(points("Paint the fence")).toBe("");

  await sheet.getByRole("button", { name: "Create task" }).click();
  await typePin(page, "4711");
  await expect(sheet).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText("Paint the fence").first()).toBeVisible();
  expect(points("Paint the fence")).toBe("150");

  // The PIN was for that one: the next is asked for again, and Settings stays shut.
  await newTask(page, "Second fence", 150);
  await expect(pinDialog(page)).toBeVisible({ timeout: 30_000 });
  await pinDialog(page).getByRole("button", { name: "Cancel" }).click();
  for (const data of [{ family_id: familyId, key: "task_points_limit", value: 9000 }, { family_id: familyId, key: "task_points_limit" }]) {
    const res = await page.request.fetch("/api/settings", { method: "value" in data ? "PUT" : "DELETE", data });
    expect(res.status()).toBe(403);
  }
  for (const [data, status] of [[{ points: 0, pin: "4711" }, 400], [{ points: 1.5, pin: "4711" }, 400], [{ points: 500 }, 403]] as const) {
    expect((await page.request.post("/api/points/task-approval", { data })).status(), JSON.stringify(data)).toBe(status);
  }
});

test("the limit is changed in Settings, behind the PIN", async ({ page }, testInfo) => {
  await establishSession(page, joinCode, `${DEVICE}-${testInfo.project.name}`);
  await expect(() => page.goto("/settings/creatures#task-points", { waitUntil: "domcontentloaded" })).toPass({ timeout: 60_000 });
  const pad = page.getByTestId("pin-pad");
  await expect(pad).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(3000);
  for (const digit of "4711") await pad.getByRole("button", { name: digit, exact: true }).click();
  const field = page.getByLabel("Points per task");
  await expect(field).toHaveValue("100", { timeout: 60_000 });
  await field.fill("20000");
  await field.press("Enter");
  await expect(field).toHaveValue("100");
  await field.fill("250");
  await field.press("Enter");
  await expect.poll(() => sql(`SELECT value FROM settings WHERE family_id = '${familyId}' AND key = 'task_points_limit'`)).toBe("250");
  await expect(field).toHaveValue("250");
});
