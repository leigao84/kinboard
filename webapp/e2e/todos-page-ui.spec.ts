import { expect, test, type Locator, type Page } from "@playwright/test";
import { execFileSync } from "child_process";
import { establishSession } from "./session";
import { acquireWholeDatabase, dbContainer, releaseWholeDatabase } from "./whole-database";

/**
 * The tasks page as a household uses it: the header line adds up from the
 * sections, a row has no delete of its own, a chore ticked today keeps its
 * place with a green check and a second tap takes it back, a person and a
 * date can be taken off a task again, delete is in the sheet with its undo,
 * and a failed load says so at once. todo-completion.spec.ts holds the
 * rules of a tick and of "Delete completed". Needs FAMILY_CODE and a running stack.
 */
const familyCode = process.env.FAMILY_CODE;
test.skip(!familyCode, "Set FAMILY_CODE for the local stack");
test.describe.configure({ mode: "serial" });
const DEVICE = "todos-page-ui";

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c", sql],
    { encoding: "utf8" },
  ).trim();
}
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

let familyId = "";
let prefix = "";
/**
 * The family's today, as the page counts it. CURRENT_DATE is UTC's: between
 * midnight in Berlin and midnight UTC that is yesterday, and a task meant to
 * be due today was overdue.
 */
const familyToday = () => `public.family_today(${q(familyId)})`;
/** Noon on the family's day before. */
const yesterdayNoon = () => `((${familyToday()} - 1 + time '12:00') AT TIME ZONE public.family_time_zone(${q(familyId)}))`;
test.beforeEach(async ({}, testInfo) => {
  await acquireWholeDatabase();
  familyId = psql(`SELECT id FROM families WHERE join_code = ${q(familyCode!)}`);
  prefix = `UI ${testInfo.project.name} ${Date.now()}`;
});
test.afterEach(() => {
  try {
    psql(`SELECT set_config('kinboard.hard_delete', 'on', false);
          DELETE FROM todo_events WHERE todo_id IN (SELECT id FROM todos WHERE family_id = ${q(familyId)} AND title LIKE ${q(`${prefix}%`)});
          DELETE FROM todo_point_awards WHERE todo_id IN (SELECT id FROM todos WHERE family_id = ${q(familyId)} AND title LIKE ${q(`${prefix}%`)});
          DELETE FROM todos WHERE family_id = ${q(familyId)} AND title LIKE ${q(`${prefix}%`)};`);
  } finally {
    releaseWholeDatabase();
  }
});
test.afterAll(async () => {
  await acquireWholeDatabase();
  try {
    psql(`DELETE FROM devices WHERE hardware_id LIKE 'e2e-${DEVICE}%'`);
  } finally {
    releaseWholeDatabase();
  }
});

async function openTodos(page: Page, name = DEVICE) {
  await establishSession(page, familyCode!, name);
  await page.goto("/todos", { waitUntil: "domcontentloaded" });
}

function row(page: Page, title: string): Locator {
  return page.locator("[data-testid=todo-row]", { hasText: title });
}

/** Opens a task's sheet by tapping its text. Retried: under `next dev` a first tap can land on a page being remounted. */
async function openSheet(page: Page, title: string): Promise<Locator> {
  // By its id: the date picker's own popover is a dialog too, while it closes.
  const dialog = page.getByTestId("todo-sheet");
  const opener = page.getByText(title, { exact: true }).first();
  await expect(opener).toBeVisible({ timeout: 30_000 });
  await expect(async () => {
    if (!(await dialog.isVisible())) await opener.click({ timeout: 2_000 });
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  return dialog;
}

test("the header line is the sections' own numbers, and rows have no delete button", async ({ page }) => {
  psql(`INSERT INTO todos (family_id, title, due_date) VALUES
          (${q(familyId)}, ${q(`${prefix} late`)}, ${familyToday()} - 3),
          (${q(familyId)}, ${q(`${prefix} today`)}, ${familyToday()});
        INSERT INTO todos (family_id, title, completed) VALUES (${q(familyId)}, ${q(`${prefix} done`)}, true);`);
  await openTodos(page);
  await expect(page.getByTestId("todos-by-person")).toHaveAttribute("data-state", "on");
  await page.getByTestId("todos-by-date").click();
  await expect(row(page, `${prefix} today`)).toBeVisible({ timeout: 30_000 });
  const summary = await page.getByTestId("todo-summary").textContent();
  const [today, overdue, done] = (summary ?? "").match(/\d+/g)!.map(Number);
  const count = async (key: string) => {
    const section = page.getByTestId(`todo-section-${key}`);
    return (await section.count()) ? Number(await section.getByTestId("todo-section-count").textContent()) : 0;
  };
  expect(today).toBe((await count("recurring")) + (await count("today")));
  expect(overdue).toBe(await count("overdue"));
  // Done: every ticked row on the list.
  expect(done).toBe(await page.locator("[data-testid=todo-row][data-done]").count());
  // "Heute fällig" is not drawn in the overdue colour.
  const todayDue = row(page, `${prefix} today`).getByText(/^(Heute fällig|Due today|À faire aujourd'hui|今天到期)$/);
  const colour = await todayDue.evaluate((el) => getComputedStyle(el.closest("span")!).color);
  const red = await row(page, `${prefix} late`).getByText(/überfällig|overdue|retard|逾期/).evaluate((el) => getComputedStyle(el.closest("span")!).color);
  expect(colour).not.toBe(red);
  // No delete on any row; a done one-off says nothing about its date.
  await expect(page.locator("[data-testid=todo-row] button", { hasText: /löschen|delete/i })).toHaveCount(0);
  await expect(row(page, `${prefix} done`)).not.toContainText(/-\d/);
});

test("a chore ticked today keeps its place with a green check, and a second tap takes it back", async ({ page }) => {
  // Done yesterday at noon (the family's day before, in any zone a test runs
  // in): due again today, so it sits among the repeating ones due.
  psql(`INSERT INTO todos (family_id, title, recurrence, last_completed, last_completed_day)
        VALUES (${q(familyId)}, ${q(`${prefix} chore`)}, 'daily', ${yesterdayNoon()}, ${familyToday()} - 1);
        INSERT INTO todo_events (family_id, todo_id, kind, day, at)
        SELECT family_id, id, 'completed', ${familyToday()} - 1, last_completed FROM todos WHERE title = ${q(`${prefix} chore`)};`);
  const before = psql(`SELECT to_char(last_completed AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') FROM todos WHERE title = ${q(`${prefix} chore`)}`);
  await openTodos(page);
  await expect(page.getByTestId("todos-by-person")).toHaveAttribute("data-state", "on");
  await page.getByTestId("todos-by-date").click();
  const chore = row(page, `${prefix} chore`);
  const section = page.getByTestId("todo-section-recurring");
  await expect(section.locator("[data-testid=todo-row]", { hasText: `${prefix} chore` })).toBeVisible({ timeout: 30_000 });
  await chore.getByRole("button", { name: /als erledigt markieren|as complete$|comme terminée$|标记为完成/i }).click();
  await expect(chore.getByTestId("todo-done-today")).toBeVisible({ timeout: 15_000 });
  // Still in the same section, now ticked.
  await expect(section.locator("[data-testid=todo-row][data-done]", { hasText: `${prefix} chore` })).toBeVisible();
  // Second tap, after a reload so the page has to ask the log for the tick before.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(chore.getByTestId("todo-done-today")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(2_500); // the app's own re-navigation after a load (CLAUDE.md, WebKit)
  await chore.getByRole("button", { name: /als unerledigt markieren|as incomplete|non terminée|标记为未完成/i }).click();
  await expect(chore.getByTestId("todo-done-today")).toHaveCount(0, { timeout: 15_000 });
  const lastCompleted = psql(`SELECT to_char(last_completed AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') FROM todos WHERE title = ${q(`${prefix} chore`)}`);
  expect(lastCompleted).toBe(before);
});

test("a chore ticked today stays exactly where it was, among several in its section", async ({ page }) => {
  // Three daily chores done yesterday (due today: "Wiederkehrend fällig"),
  // high, medium and low priority so their order is fixed; two weekly ones
  // done 9 and 10 days ago (overdue), the older first.
  psql(`INSERT INTO todos (family_id, title, recurrence, priority, last_completed, last_completed_day) VALUES
        (${q(familyId)}, ${q(`${prefix} due A`)}, 'daily', 'high', ${yesterdayNoon()}, ${familyToday()} - 1),
        (${q(familyId)}, ${q(`${prefix} due B`)}, 'daily', 'medium', ${yesterdayNoon()}, ${familyToday()} - 1),
        (${q(familyId)}, ${q(`${prefix} due C`)}, 'daily', 'low', ${yesterdayNoon()}, ${familyToday()} - 1),
        (${q(familyId)}, ${q(`${prefix} late 1`)}, 'weekly', 'medium', now() - interval '10 days', ${familyToday()} - 10),
        (${q(familyId)}, ${q(`${prefix} late 2`)}, 'weekly', 'medium', now() - interval '9 days', ${familyToday()} - 9);`);
  await openTodos(page);
  await expect(page.getByTestId("todos-by-person")).toHaveAttribute("data-state", "on");
  await page.getByTestId("todos-by-date").click();
  const order = (section: string) =>
    page.getByTestId(`todo-section-${section}`).locator("[data-testid=todo-row]", { hasText: prefix })
      .evaluateAll((rows) => rows.map((r) => `${r.querySelector("p span.line-clamp-2")?.textContent?.replace(/^.* /, "")}${r.hasAttribute("data-done") ? "✓" : ""}`));
  await expect.poll(() => order("recurring"), { timeout: 30_000 }).toEqual(["A", "B", "C"]);
  await expect.poll(() => order("overdue")).toEqual(["1", "2"]);
  await page.waitForTimeout(2_500); // the app's own re-navigation after a load (CLAUDE.md, WebKit)

  const tickRow = (title: string) =>
    row(page, `${prefix} ${title}`).getByRole("button", { name: /als erledigt markieren|as complete$|comme terminée$|标记为完成/i }).click();
  await tickRow("due A");
  await expect(row(page, `${prefix} due A`).getByTestId("todo-done-today")).toBeVisible({ timeout: 15_000 });
  await tickRow("late 1");
  await expect(row(page, `${prefix} late 1`).getByTestId("todo-done-today")).toBeVisible({ timeout: 15_000 });
  // Same sections, same places, now with their checks.
  await expect.poll(() => order("recurring")).toEqual(["A✓", "B", "C"]);
  await expect.poll(() => order("overdue")).toEqual(["1✓", "2"]);
});

test("correcting a title keeps the date and the points another screen changed meanwhile", async ({ page }) => {
  psql(`INSERT INTO todos (family_id, title, due_date, points) VALUES (${q(familyId)}, ${q(`${prefix} tpyo`)}, CURRENT_DATE + 3, 1)`);
  await openTodos(page);
  const sheet = await openSheet(page, `${prefix} tpyo`);
  // The other parent, on the phone, while this sheet is open.
  psql(`UPDATE todos SET due_date = CURRENT_DATE + 10, points = 4 WHERE title = ${q(`${prefix} tpyo`)}`);
  await sheet.getByRole("textbox").first().fill(`${prefix} typo`);
  await sheet.getByRole("button", { name: /^(Speichern|Save|Enregistrer|保存)$/ }).click();
  await expect(sheet).toBeHidden({ timeout: 15_000 });
  await expect.poll(() => psql(`SELECT (due_date - CURRENT_DATE) || ' ' || points FROM todos WHERE title = ${q(`${prefix} typo`)}`)).toBe("10 4");
});

test("a person and a date can be taken off a task, and delete is in the sheet with its undo", async ({ page }) => {
  const person = psql(`SELECT id FROM people WHERE family_id = ${q(familyId)} AND deleted_at IS NULL ORDER BY created_at LIMIT 1`);
  expect(person, "the family has people").toMatch(/^[0-9a-f-]{36}$/);
  psql(`INSERT INTO todos (family_id, title, person_id, due_date) VALUES (${q(familyId)}, ${q(`${prefix} edit`)}, ${q(person)}, CURRENT_DATE + 3)`);
  await openTodos(page);
  let sheet = await openSheet(page, `${prefix} edit`);
  await sheet.getByLabel(/^(Zuweisen an|Assign to|Assigner à|指派给)$/).click();
  await page.getByRole("option", { name: /^(Niemand|Nobody|Personne|无人)$/ }).click();
  await sheet.getByLabel(/^(Fällig am|Due date|Date d'échéance|到期日期)$/).click();
  await page.getByRole("button", { name: /^(Kein Datum|No date|Pas de date|无日期)$/ }).click();
  await sheet.getByRole("button", { name: /^(Speichern|Save|Enregistrer|保存)$/ }).click();
  await expect(sheet).toBeHidden({ timeout: 20_000 }); // a `next dev` still compiling can take a while over the save
  await expect.poll(() => psql(`SELECT coalesce(person_id::text, 'null') || ',' || coalesce(due_date::text, 'null') FROM todos WHERE title = ${q(`${prefix} edit`)}`))
    .toBe("null,null");

  sheet = await openSheet(page, `${prefix} edit`);
  await sheet.getByRole("button", { name: /^(Aufgabe löschen|Delete task|Supprimer la tâche|删除任务)$/ }).click();
  await expect(sheet).toBeHidden({ timeout: 20_000 });
  await expect(row(page, `${prefix} edit`)).toHaveCount(0, { timeout: 15_000 });
  await page.getByRole("button", { name: /^(Rückgängig|Undo|Annuler|撤销)$/ }).click();
  // The restore goes through /api/recycle-bin, which `next dev` may compile first.
  await expect(row(page, `${prefix} edit`)).toBeVisible({ timeout: 45_000 });
});

test.describe("a failed load", () => {
  // The service worker answers before page.route would (CLAUDE.md): block it.
  test.use({ serviceWorkers: "block" });

  test("says so at once, without claiming zero tasks", async ({ page }) => {
    await establishSession(page, familyCode!, `${DEVICE}-fail`);
    let hits = 0;
    let firstHit = 0;
    await page.route(/\/rest\/v1\/todos\?/, (route) => {
      if (hits++ === 0) firstHit = Date.now();
      return route.fulfill({ status: 500, contentType: "application/json", body: '{"message":"boom"}' });
    });
    await page.goto("/todos", { waitUntil: "domcontentloaded" });
    // The first failure shows; the query's retries (~15 s of them) do not hold it back.
    await expect.poll(() => hits, { timeout: 30_000 }).toBeGreaterThan(0);
    await expect(page.getByText(/konnten nicht geladen werden|Failed to load tasks|Échec du chargement des tâches|任务加载失败/)).toBeVisible({ timeout: 8_000 });
    expect(Date.now() - firstHit, "from the first failed request to the message").toBeLessThan(8_000);
    await expect(page.getByTestId("todo-summary")).toHaveCount(0);
  });
});
