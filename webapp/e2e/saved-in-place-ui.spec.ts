import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { establishSession } from "./session";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { routeSetting } from "./helpers/route-setting";
import { dbContainer } from "./whole-database";

/**
 * What was saved lights up in its place for two seconds (use-show-saved.ts),
 * a settings page's button says so itself (save-button.tsx), and only an
 * entry that is not on the page is said in a message at the edge. Tasks
 * closed their sheet without a word before, notes said it at the edge.
 */
test.skip(!process.env.FAMILY_CODE, "needs a running stack");
test.use({ locale: "de-DE", serviceWorkers: "block" });

let family: OwnFamily;
let prefix: string;
test.beforeAll(({}, info) => {
  prefix = `e2e-saved-${info.project.name}-`;
  family = createOwnFamily(prefix);
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c",
    `INSERT INTO todos (family_id, title, created_at) SELECT '${family.id}', 'Aufgabe ' || lpad(n::text, 2, '0'), now() - n * interval '1 hour' FROM generate_series(1, 30) n;
     INSERT INTO notes (family_id, content) VALUES ('${family.id}', 'Schuhgröße 33')`]);
});
test.afterAll(() => deleteOwnFamilies(prefix));

async function open(page: Page, path: string, motion = "auto") {
  await establishSession(page, family.joinCode, `saved-${test.info().project.name}`);
  await page.addInitScript((level) => localStorage.setItem("tiedenwerk_motion", level), motion);
  await expect(async () => {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  }).toPass({ timeout: 90_000 });
  await page.waitForLoadState("load");
  await page.waitForTimeout(1_000);
}

const row = (page: Page, title: string) => page.getByTestId("todo-row").filter({ hasText: title });
const toasts = (page: Page) => page.locator("[data-sonner-toast]");

async function rename(page: Page, from: string, to: string) {
  await row(page, from).getByRole("button").last().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input").first().fill(to);
  await dialog.getByRole("button", { name: /Speichern|Aktualisieren/ }).last().click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
}

for (const motion of ["auto", "off"]) {
  test(`a saved task lights up in its place, and then all is as before (animations ${motion})`, async ({ page }) => {
    test.setTimeout(150_000);
    await open(page, "/todos", motion);
    await expect(row(page, "Aufgabe 03")).toBeVisible({ timeout: 60_000 });
    await rename(page, "Aufgabe 03", "Aufgabe 03 neu");
    const saved = row(page, "Aufgabe 03 neu");
    await expect(saved).toHaveAttribute("data-mark", "saved");
    await expect(saved.locator(".entry-mark-label")).toHaveText("Gespeichert");
    await expect(page.locator("#announcer")).toHaveText("Gespeichert");
    await expect(saved).toBeInViewport();
    await expect(toasts(page)).toHaveCount(0);
    await expect(saved).not.toHaveAttribute("data-mark", /./, { timeout: 4_000 });
    await expect(page.locator(".entry-mark-label")).toHaveCount(0);
    await rename(page, "Aufgabe 03 neu", "Aufgabe 03");
    await expect(row(page, "Aufgabe 03")).toBeVisible();
  });
}

test("the list scrolls to a saved entry that is out of sight", async ({ page }) => {
  test.setTimeout(150_000);
  await open(page, "/todos");
  await expect(row(page, "Aufgabe 01")).toBeVisible({ timeout: 60_000 });
  await row(page, "Aufgabe 30").getByRole("button").last().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input").first().fill("Aufgabe 30 neu");
  await page.evaluate(() => window.scrollTo(0, 0));
  await dialog.getByRole("button", { name: /Speichern|Aktualisieren/ }).last().click();
  await expect(row(page, "Aufgabe 30 neu")).toHaveAttribute("data-mark", "saved");
  await expect(row(page, "Aufgabe 30 neu")).toBeInViewport();
});

test("a note lights up instead of a message, a note the search hides is said at the edge", async ({ page }) => {
  test.setTimeout(150_000);
  await open(page, "/notes");
  const note = page.getByTestId("note-card");
  await note.click({ timeout: 60_000 });
  const dialog = page.getByRole("dialog");
  await dialog.locator("textarea").fill("Schuhgröße 34");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(note).toHaveAttribute("data-mark", "saved");
  await expect(toasts(page)).toHaveCount(0);

  await page.getByPlaceholder("Notizen durchsuchen").fill("Schuhgröße");
  await note.click();
  await dialog.locator("textarea").fill("Größe 35");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(toasts(page)).toBeVisible();
});

test("a settings button says it itself, as wide as before", async ({ page }) => {
  test.setTimeout(150_000);
  await open(page, "/settings/videos");
  const button = page.locator("main button").filter({ hasText: "Speichern" });
  await expect(button).toBeEnabled({ timeout: 60_000 });
  const before = (await button.boundingBox())!;
  await button.click();
  await expect(button).toHaveAttribute("data-saved", "");
  expect(await button.evaluate((el) => (el as HTMLElement).innerText.trim())).toBe("Gespeichert");
  expect((await button.boundingBox())!.width).toBeCloseTo(before.width, 0);
  await expect(toasts(page)).toHaveCount(0);
  await expect(button).not.toHaveAttribute("data-saved", /.*/, { timeout: 4_000 });
});

test("the photo search terms say it too, before their button goes", async ({ page }) => {
  test.setTimeout(150_000);
  let saves = 0;
  let stored: unknown = { access_key: "e2e-not-a-key", monthly_terms: {} };
  await page.route(/\/api\/settings(\?|$)/, async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      return /key=unsplash(&|$)/.test(request.url()) ? route.fulfill({ json: { value: stored } }) : route.fallback();
    }
    const sent = request.postDataJSON() as { key?: string; value?: unknown };
    if (sent.key !== "unsplash") return route.fallback();
    saves++;
    stored = sent.value;
    return route.fulfill({ json: { success: true } });
  });
  await routeSetting(page, "photo_source", () => ({ value: { source: "unsplash" } }));
  await open(page, "/settings/photos");
  await page.locator("#photo-terms-1").fill("Rodeln", { timeout: 60_000 });
  await page.locator("#photo-terms-1").press("Enter");
  const button = page.locator("#search-terms button").filter({ hasText: "Suchbegriffe speichern" });
  await button.click();
  await expect(button).toHaveAttribute("data-saved", "");
  expect(await button.evaluate((el) => (el as HTMLElement).innerText.trim())).toBe("Gespeichert");
  await expect(toasts(page)).toHaveCount(0);
  await expect(button).toHaveCount(0, { timeout: 4_000 });
  expect(saves).toBe(1);
});
