import { execFileSync } from "node:child_process";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { establishSession } from "./session";
import { createOwnFamily, deleteOwnFamilies, type OwnFamily } from "./helpers/own-family";
import { dbContainer } from "./whole-database";

/**
 * What is tapped answers at once, and a spinner comes only after half a
 * second, in the same place. A task's tick used to give way to a spinner
 * until the server had answered, and a row lay under the finger unmoved.
 */
test.skip(!process.env.FAMILY_CODE, "needs a running stack");
test.use({ locale: "de-DE", serviceWorkers: "block" });

let family: OwnFamily;
let prefix: string;
test.beforeAll(({}, info) => {
  prefix = `e2e-press-${info.project.name}-`;
  family = createOwnFamily(prefix);
  execFileSync("docker", ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-c",
    `INSERT INTO todos (family_id, title) VALUES ('${family.id}', 'Katze füttern'), ('${family.id}', 'Altglas wegbringen');
     INSERT INTO recipes (family_id, title) VALUES ('${family.id}', 'Lasagne')`]);
});
test.afterAll(() => deleteOwnFamilies(prefix));

async function open(page: Page, path: string, motion?: string) {
  await establishSession(page, family.joinCode, `press-${test.info().project.name}`);
  if (motion) await page.addInitScript((level) => localStorage.setItem("tiedenwerk_motion", level), motion);
  await expect(async () => {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  }).toPass({ timeout: 90_000 });
  await page.waitForLoadState("load");
  await page.waitForTimeout(1_000);
}

for (const motion of ["auto", "off"]) {
  test(`a task is ticked at once, spins after half a second and goes back when it fails (animations ${motion})`, async ({ page }) => {
    test.setTimeout(150_000);
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    let hits = 0;
    await page.route(/\/rest\/v1\/todos/, async (route) => {
      if (route.request().method() !== "PATCH") return route.fallback();
      hits++;
      await held;
      await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
    });
    await open(page, "/todos", motion);
    const row = page.getByTestId("todo-row").filter({ hasText: "Katze füttern" });
    await expect(row).toBeVisible({ timeout: 60_000 });
    const seen = await row.evaluate(async (el) => {
      const spins = () => {
        const spinner = el.querySelector("svg.animate-spin");
        return !!spinner && getComputedStyle(spinner).visibility === "visible";
      };
      el.querySelector("button")!.click();
      const start = performance.now();
      const out = { ticked: Infinity, spun: Infinity };
      while (performance.now() - start < 2_000) {
        await new Promise(requestAnimationFrame);
        const at = performance.now() - start;
        if (el.hasAttribute("data-done")) out.ticked = Math.min(out.ticked, at);
        if (spins()) out.spun = Math.min(out.spun, at);
      }
      return out;
    });
    expect(hits).toBe(1);
    expect(seen.ticked, "the tick").toBeLessThan(200);
    expect(seen.spun, "the spinner").toBeGreaterThan(400);
    expect(seen.spun, "the spinner").toBeLessThan(1_200);
    answer();
    await expect(row).not.toHaveAttribute("data-done", /.*/);
    await expect(page.locator("[data-sonner-toast]")).toBeVisible();
  });
}

test("the quick add keeps its word until the spinner comes", async ({ page }) => {
  test.setTimeout(150_000);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  let hits = 0;
  await page.route(/\/rest\/v1\/todos/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    hits++;
    await held;
    await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
  });
  await open(page, "/todos");
  const entry = page.locator(".quick-entry");
  await entry.locator("input").fill("Blumen gießen", { timeout: 60_000 });
  const seen = await entry.evaluate(async (el) => {
    const button = el.querySelector("button")!;
    const shown = (of: Element | null | undefined) => !!of && getComputedStyle(of).visibility === "visible";
    button.click();
    const start = performance.now();
    const out = { blank: 0, both: 0, spun: Infinity };
    while (performance.now() - start < 1_500) {
      await new Promise(requestAnimationFrame);
      const spinner = shown(button.querySelector("svg.animate-spin"));
      const word = [...button.querySelectorAll("span:not(.busy-icon)"), ...(button.children.length ? [] : [button])].some((s) => s.textContent!.trim() !== "" && shown(s));
      if (!spinner && !word) out.blank++;
      if (spinner && word) out.both++;
      if (spinner) out.spun = Math.min(out.spun, performance.now() - start);
    }
    return out;
  });
  expect(hits).toBe(1);
  expect(seen.blank, "frames with nothing on the button").toBe(0);
  // The two take turns in animations of the same length, a frame apart at most.
  expect(seen.both).toBeLessThanOrEqual(2);
  expect(seen.spun).toBeGreaterThan(400);
  expect(seen.spun).toBeLessThan(1_200);
  answer();
  await expect(page.locator("[data-sonner-toast]")).toBeVisible();
});

const tinted = (of: Locator) => of.evaluate((el) => getComputedStyle(el).backgroundImage.includes("gradient"));
async function press(page: Page, on: Locator) {
  const box = (await on.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
}
/** Let go somewhere else: nothing is opened. */
async function letGo(page: Page) {
  await page.mouse.move(2, 2);
  await page.mouse.up();
}

test("a row colours as a whole while it is pressed, a card's own button alone", async ({ page }) => {
  test.setTimeout(150_000);
  await open(page, "/todos");
  const row = page.getByTestId("todo-row").filter({ hasText: "Altglas" });
  await expect(row).toBeVisible({ timeout: 60_000 });
  expect(await tinted(row)).toBe(false);
  await press(page, row.getByRole("button").last());
  expect(await tinted(row)).toBe(true);
  await letGo(page);
  expect(await tinted(row)).toBe(false);

  await open(page, "/recipes");
  const card = page.locator("main a[data-entry]").first();
  const face = card.locator(".card-surface");
  const heart = card.getByRole("button");
  await expect(card).toBeVisible({ timeout: 60_000 });
  await press(page, card.getByRole("heading"));
  expect(await tinted(face)).toBe(true);
  await letGo(page);
  await press(page, heart);
  expect(await tinted(heart)).toBe(true);
  expect(await tinted(face)).toBe(false);
  await letGo(page);
});
