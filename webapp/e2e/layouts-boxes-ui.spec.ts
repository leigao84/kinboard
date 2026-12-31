import { expect, test } from "@playwright/test";

/**
 * The layout primitives, rendered on the dev page /dev/layout-boxes: a list
 * that shows whole rows and a "+n", and a value fitted to a box. Needs a
 * running dev server (PLAYWRIGHT_BASE_URL), no family session.
 */
test.skip(!process.env.PLAYWRIGHT_BASE_URL, "needs PLAYWRIGHT_BASE_URL: a running dev server");
test.use({ serviceWorkers: "block", viewport: { width: 1000, height: 900 } });

test.beforeEach(async ({ page }) => {
  await page.goto("/dev/layout-boxes");
  await expect(page.getByTestId("list-full")).toBeVisible({ timeout: 60_000 });
});

test("a list shows whole rows that fit, then +n", async ({ page }) => {
  const box = page.getByTestId("list-full");
  await expect(box.locator("[data-list-shown]").first()).toBeVisible();
  const root = box.locator("[data-list-shown]").first();
  const shown = Number(await root.getAttribute("data-list-shown"));
  const more = Number(await root.getAttribute("data-list-more"));
  expect(shown).toBeGreaterThan(0);
  expect(shown).toBeLessThan(10);
  expect(more).toBe(10 - shown);
  const visible = root.locator("[data-list-visible]");
  await expect(visible.getByTestId("list-row")).toHaveCount(shown);
  await expect(visible.getByTestId("list-more")).toHaveText(`+${more}`);
  // Readable on the screensaver's dark photo: its own light colour, not the page's text colour.
  const color = await visible.getByTestId("list-more").evaluate((el) => getComputedStyle(el).color);
  const [r, g, bl, alpha = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
  expect(Math.min(r, g, bl), color).toBeGreaterThan(240);
  expect(alpha, color).toBeGreaterThanOrEqual(0.7);
  const b = (await box.boundingBox())!;
  expect(b.height).toBeCloseTo(300, 0);
  for (const child of await visible.locator("[data-testid]").all()) {
    const c = (await child.boundingBox())!;
    expect(c.y).toBeGreaterThanOrEqual(b.y - 0.5);
    expect(c.y + c.height).toBeLessThanOrEqual(b.y + b.height + 0.5);
  }
});

test("an empty list shows the empty node and keeps its box", async ({ page }) => {
  const box = page.getByTestId("list-empty");
  await expect(box.getByTestId("list-empty-node")).toBeVisible();
  const b = (await box.boundingBox())!;
  expect(b.height).toBeCloseTo(300, 0);
  const e = (await box.getByTestId("list-empty-node").boundingBox())!;
  expect(e.y + e.height).toBeLessThanOrEqual(b.y + b.height + 0.5);
});

/** How large the value is drawn, and the largest size its box has room for: measured on a copy, size by size. */
const fitOf = (page: import("@playwright/test").Page, id: string) =>
  page.getByTestId(id).evaluate((box) => {
    const text = box.querySelector<HTMLElement>("[data-testid=fit-text]")!;
    const copy = text.cloneNode(true) as HTMLElement;
    copy.style.position = "absolute";
    copy.style.visibility = "hidden";
    for (const el of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) el.style.setProperty("transition", "none", "important");
    box.appendChild(copy);
    const fits = (size: number) => {
      copy.style.fontSize = `${size}px`;
      const r = copy.getBoundingClientRect();
      return r.width <= box.clientWidth && r.height <= box.clientHeight;
    };
    let largest = 1;
    while (largest < 500 && fits(largest + 1)) largest++;
    copy.remove();
    return { drawn: parseFloat(text.style.fontSize), largest };
  });

for (const [id, w, h] of [["fit-wide", 400, 120], ["fit-tall", 120, 400]] as const) {
  test(`a value fitted in ${w}x${h} fills one axis and overflows neither`, async ({ page }) => {
    const box = page.getByTestId(id);
    // Whole pixels of text: the next larger size would not fit, however much room is left over.
    await expect.poll(async () => {
      const { drawn, largest } = await fitOf(page, id);
      return drawn - largest;
    }, { timeout: 10_000 }).toBe(0);
    const b = (await box.boundingBox())!;
    const t = (await box.getByTestId("fit-text").boundingBox())!;
    expect(b.width).toBeCloseTo(w, 0);
    expect(b.height).toBeCloseTo(h, 0);
    expect(t.width).toBeLessThanOrEqual(w + 1.5);
    expect(t.height).toBeLessThanOrEqual(h + 1.5);
  });
}

test.describe("with animations reduced", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  /*
    Every element then has a 0.01ms transition, and a new font size reaches the text one level
    of nesting per frame: the fit read it with the old width. In WebKit it swung for good, and
    the clock of a designed idle screen came up tiny, or too large to be seen at all.
  */
  test("a value with its text some elements down comes to rest at the size that fits", async ({ page }) => {
    await expect(page.locator("html")).not.toHaveAttribute("data-motion", "full");
    const ids = ["fit-nested-wide", "fit-nested-flat", "fit-nested-tall"];
    for (let round = 0; round < 4; round++) {
      if (round > 0) await page.reload();
      await expect(page.getByTestId(ids[0])).toBeVisible();
      await page.waitForTimeout(1_500);
      for (const id of ids) {
        const { drawn, largest } = await fitOf(page, id);
        // A size one pixel short is kept on purpose (nextFitSize).
        expect(largest - drawn, `${id}, load ${round}: ${drawn}px of ${largest}px`).toBeGreaterThanOrEqual(0);
        expect(largest - drawn, `${id}, load ${round}: ${drawn}px of ${largest}px`).toBeLessThanOrEqual(1);
      }
    }
  });
});

/** The energy/Tesla card: inside its box at any size, side by side when flat, never above its text size. */
async function cardFacts(page: import("@playwright/test").Page, testId: string) {
  const box = page.getByTestId(testId);
  const card = box.locator("[data-fills-box]");
  const content = box.locator("[data-fitted-content]");
  await expect(content).toHaveCSS("visibility", "visible");
  const b = (await box.boundingBox())!;
  const c = (await content.boundingBox())!;
  const font = await content.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  return { b, c, font, wide: await card.getAttribute("data-wide") };
}

test("the energy card fits a flat box of one line, side by side", async ({ page }) => {
  const { b, c, font, wide } = await cardFacts(page, "card-flat");
  expect(wide).toBe("true");
  expect(font).toBeLessThanOrEqual(16);
  expect(font).toBeGreaterThan(4);
  expect(c.x).toBeGreaterThanOrEqual(b.x - 0.5);
  expect(c.y).toBeGreaterThanOrEqual(b.y - 0.5);
  expect(c.x + c.width).toBeLessThanOrEqual(b.x + b.width + 0.5);
  expect(c.y + c.height).toBeLessThanOrEqual(b.y + b.height + 0.5);
});

test("in a small square box the figures stack and shrink to fit", async ({ page }) => {
  const { b, c, font, wide } = await cardFacts(page, "card-small");
  expect(wide).toBe("false");
  expect(font).toBeLessThan(16);
  expect(c.y + c.height).toBeLessThanOrEqual(b.y + b.height + 0.5);
  expect(c.x + c.width).toBeLessThanOrEqual(b.x + b.width + 0.5);
});

test("in a large box the figures keep the box's text size instead of growing", async ({ page }) => {
  const { font } = await cardFacts(page, "card-large");
  expect(font).toBe(16);
});

test("the energy card keeps its size whichever way the grid flows, and however much", async ({ page }) => {
  for (const [exporting, importing] of [["card-small", "card-importing"], ["card-flat", "card-flat-importing"]]) {
    const a = await cardFacts(page, exporting);
    const b = await cardFacts(page, importing);
    expect(b.font, importing).toBe(a.font);
    expect(b.c.width, importing).toBeCloseTo(a.c.width, 0);
    expect(b.c.height, importing).toBeCloseTo(a.c.height, 0);
  }
});

test("the car's card keeps its size while the car charges, and says so", async ({ page }) => {
  for (const id of ["car-flat", "car-tall"]) {
    const parked = await cardFacts(page, id);
    const charging = await cardFacts(page, `${id}-charging`);
    expect(charging.font, id).toBe(parked.font);
    expect(charging.c.width, id).toBeCloseTo(parked.c.width, 0);
    expect(charging.c.height, id).toBeCloseTo(parked.c.height, 0);
    await expect(page.getByTestId(id)).toContainText("479");
    await expect(page.getByTestId(`${id}-charging`)).toContainText(/11[.,]0/);
    await expect(page.getByTestId(`${id}-charging`)).toContainText("100");
  }
});
