import { expect, type Locator, type Page } from "@playwright/test";

/** A point on the screen. */
export interface Point {
  x: number;
  y: number;
}

/** A mouse drag in small steps, let go only when `release` is not false. */
export async function dragMouse(page: Page, from: Point, to: Point, release = true): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  if (release) await page.mouse.up();
}

/**
 * One finger. In Chromium the browser's own touch input, which scrolls, taps
 * and cancels like a hand's does. WebKit takes no such input from outside, so
 * there the page is sent the touch events themselves; what Safari does with
 * them by itself (scrolling, the click after a tap) is not part of that.
 */
export async function finger(page: Page) {
  const chromium = page.context().browser()?.browserType().name() === "chromium";
  const cdp = chromium ? await page.context().newCDPSession(page) : null;
  let at: Point = { x: 0, y: 0 };
  const send = async (type: "touchstart" | "touchmove" | "touchend", p: Point) => {
    if (cdp) {
      const kind = { touchstart: "touchStart", touchmove: "touchMove", touchend: "touchEnd" } as const;
      await cdp.send("Input.dispatchTouchEvent", { type: kind[type], touchPoints: type === "touchend" ? [] : [{ x: p.x, y: p.y }] });
      return;
    }
    await page.evaluate(
      ({ type, x, y }) => {
        const w = window as unknown as { __finger?: Element };
        if (type === "touchstart") w.__finger = document.elementFromPoint(x, y)!;
        const target = w.__finger!;
        const event = new Event(type, { bubbles: true, cancelable: true });
        const touch = { identifier: 1, target, clientX: x, clientY: y, pageX: x, pageY: y };
        Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [touch] });
        Object.defineProperty(event, "changedTouches", { value: [touch] });
        target.dispatchEvent(event);
      },
      { type, ...p },
    );
  };
  return {
    /** The browser's own touch input, rather than events made by the page. */
    real: chromium,
    async down(p: Point) {
      at = p;
      await send("touchstart", p);
    },
    async move(to: Point, steps = 8, pause = 16) {
      const from = at;
      for (let i = 1; i <= steps; i++) {
        at = { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps };
        await send("touchmove", at);
        if (pause) await page.waitForTimeout(pause);
      }
    },
    up: () => send("touchend", at),
  };
}

export const centre = async (locator: Locator): Promise<Point> => {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** The week's hour grid as drawn: where a day and a time of day are on the screen. */
export async function weekPoint(page: Page, day: string, hour: number): Promise<Point> {
  const grid = page.locator("[data-time-grid]");
  const [start, height] = await grid.evaluate((el) => [Number((el as HTMLElement).dataset.startHour), Number((el as HTMLElement).dataset.hourHeight)]);
  const box = (await page.locator(`[data-day-column="${day}"]`).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + (hour - start) * height };
}

/** The page has settled and the dragging code is there. */
export async function readyToDrag(page: Page): Promise<void> {
  await expect(page.locator("[data-event-drag] [data-can-move]").first()).toBeAttached({ timeout: 90_000 });
}
