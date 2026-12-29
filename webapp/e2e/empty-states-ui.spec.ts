import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { establishSession } from "./session";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { dbContainer } from "./whole-database";

/**
 * A page with nothing on it looks the same everywhere: a symbol, a sentence
 * on what will be here, and one filled button that makes it (empty-state.tsx).
 * Videos, media and the calendar's day had forms of their own, others only a
 * text link or no sentence. Where a search or a filter finds nothing, the
 * button is the same quiet "Filter zurücksetzen".
 */
test.skip(!process.env.FAMILY_CODE, "needs a running stack");
test.use({ locale: "de-DE", serviceWorkers: "block" });

let family: OwnFamily;
let prefix: string;
test.beforeAll(({}, info) => {
  prefix = `e2e-empty-${info.project.name}-`;
  family = createOwnFamily(prefix);
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c",
    `INSERT INTO people (family_id, name, color, is_child) VALUES ('${family.id}', 'Lena', '#8a5bb0', true);
     INSERT INTO settings (family_id, key, value) VALUES ('${family.id}', 'videos_services', '[]');
     INSERT INTO calendars (family_id, name, color) VALUES ('${family.id}', 'Familie', '#3f7fb5');
     INSERT INTO notes (family_id, content) VALUES ('${family.id}', 'Schuhgröße 33')`]);
});
test.afterAll(() => deleteOwnFamilies(prefix));

async function open(page: Page, path: string) {
  await establishSession(page, family.joinCode, `empty-${test.info().project.name}`);
  await expect(async () => {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  }).toPass({ timeout: 90_000 });
}

const PAGES = ["/todos", "/recipes", "/birthdays", "/meals", "/shopping", "/stonks", "/vehicles", "/pocket-money", "/videos", "/media", "/schedule"];

for (const path of PAGES) {
  test(`${path} without anything on it: a symbol, a sentence and one filled button`, async ({ page }) => {
    test.setTimeout(150_000);
    await open(page, path);
    const empty = page.getByTestId("empty-state");
    await expect(empty).toBeVisible({ timeout: 60_000 });
    await expect(empty.locator("svg").first()).toBeVisible();
    const [title, sentence] = await empty.locator("p").allInnerTexts();
    expect(title.length).toBeGreaterThan(5);
    expect(sentence.length, `${path}: the sentence`).toBeGreaterThan(20);
    const filled = empty.locator(".bg-primary:is(button, a)");
    await expect(filled).toHaveCount(1);
    expect((await filled.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
}

test("a search that finds nothing offers to reset it, and does", async ({ page }) => {
  test.setTimeout(150_000);
  await open(page, "/notes");
  const search = page.getByPlaceholder("Notizen durchsuchen");
  await search.fill("gibt es nicht", { timeout: 60_000 });
  await page.getByTestId("empty-state").getByRole("button", { name: "Filter zurücksetzen" }).click();
  await expect(search).toHaveValue("");
  await expect(page.getByTestId("note-card")).toBeVisible();
});
