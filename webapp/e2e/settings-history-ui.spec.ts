import { expect, test } from "@playwright/test";
import { establishSession } from "./session";
import { routeSetting } from "./helpers/route-setting";

const code = process.env.FAMILY_CODE;
test.skip(!code, "Needs a family session");
test.use({ serviceWorkers: "block", locale: "de-DE", viewport: { width: 320, height: 844 } });

test("changing paper updates both previews and preserves the note", async ({ page }) => {
  await establishSession(page, code!, "note-settings");
  const original = { style: "sticky", paper: "yellow", updatedAt: "2026-01-02T03:04:05Z" };
  let saved = original;
  await routeSetting(page, "family_note", () => ({ value: saved }));
  await page.route("**/api/settings", route => {
    saved = route.request().postDataJSON().value;
    return route.fulfill({ json: { value: saved } });
  });
  await page.goto("/settings/notes");
  const paper = page.locator("#paper button").nth(2);
  await expect(page.locator("#paper [aria-pressed=true]")).toHaveCount(1);
  await paper.click();
  await expect(paper).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => saved).toEqual({ ...original, paper: "mint" });
  const color = await paper.evaluate(el => getComputedStyle(el).backgroundColor);
  const previews = page.locator("#style button > span");
  await expect(previews).toHaveCount(2);
  for (const preview of await previews.all()) await expect(preview).toHaveCSS("background-color", color);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("cancel a named purge and restore the same item on a narrow phone", async ({ page }) => {
  await establishSession(page, code!, "bin-settings");
  const item = { id: "demo", table: "notes", title: "Notiz".repeat(12), deleted_at: new Date().toISOString() };
  const writes: unknown[] = [];
  await page.route("**/api/recycle-bin?*", route =>
    route.fulfill({ json: { items: writes.length ? [] : [item] } }));
  await page.route("**/api/recycle-bin", route => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  await page.goto("/settings/recycle-bin");
  await page.getByRole("button", { name: new RegExp(item.title) }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText(item.title);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(writes).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.locator("main button").filter({ hasText: /Wiederherstellen|Restore/i }).click();
  await expect.poll(() => writes).toEqual([expect.objectContaining({ action: "restore", id: item.id })]);
});

test("the task log wraps long titles and offers all four retention windows", async ({ page }) => {
  await establishSession(page, code!, "log-settings");
  const title = "Hausaufgaben".repeat(8);
  await page.route("**/rest/v1/todo_events?*", route => route.fulfill({ json: [
    { id: "sample", kind: "completed", at: new Date().toISOString(), detail: { title, source: "server" } },
  ] }));
  await page.goto("/settings/task-log");
  await expect(page.getByText(title)).toBeVisible();
  await expect(page.locator("#retention button")).toHaveCount(4);
  await expect(page.locator("#retention [aria-pressed=true]")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
