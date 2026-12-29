import { test, expect } from "@playwright/test";
import { createOwnFamily, deleteOwnFamilies } from "./helpers/own-family";
import { establishSession } from "./session";

/**
 * Two things only a rendered page can settle.
 *
 * The widget must be PRESENT when idle — the opposite of the media widget's
 * rule, and therefore the single most likely thing for someone to "fix" by
 * pattern-matching between the two. A timer has no origin but this screen, so
 * a widget that hides when idle can never start the thing it exists to show.
 *
 * And a finished timer must stay until somebody dismisses it: an alarm that
 * clears itself is not an alarm.
 */

const DEVICE_NAME = process.env.PLAYWRIGHT_DEVICE_NAME ?? "Timer Widget Test";

test.describe("the timer widget", () => {
  test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");
  // One worker, so the family below is made and joined once.
  test.describe.configure({ mode: "serial" });

  // A family of its own: a timer that rings is on every page of the family,
  // which would push down the pages other specs are measuring.
  let familyCode = "";
  let prefix = "";
  test.beforeAll(({}, testInfo) => {
    prefix = `e2e-timer-widget-${testInfo.project.name}-`;
    familyCode = createOwnFamily(prefix).joinCode;
  });
  test.afterAll(() => {
    if (prefix) deleteOwnFamilies(prefix);
  });

  test("is present when no timer is running", async ({ page }) => {
    await establishSession(page, familyCode, DEVICE_NAME);
    await page.goto("/");
    await page.waitForSelector(".hero-block", { timeout: 20_000 });
    await page.waitForTimeout(2500);
    // The presets are the whole point of the idle state: they are how a timer
    // gets started at all.
    await expect(page.getByRole("button", { name: "3 min" })).toBeVisible();
  });

  test("a started timer counts down, and a finished one stays until dismissed", async ({ page }, testInfo) => {
    await establishSession(page, familyCode, DEVICE_NAME);
    await page.goto("/");
    await page.waitForSelector(".hero-block", { timeout: 20_000 });
    await page.waitForTimeout(2500);

    // The label marks this run's row, a retry's included.
    const label = `probe-${testInfo.project.name}-${Date.now()}`;

    // Start the shortest thing we can and let it elapse: a 3-minute preset is
    // too slow for a test, so drive the API directly with a 2-second duration.
    await page.evaluate(async (timerLabel) => {
      const raw = decodeURIComponent(
        document.cookie.split("; ").find((c) => c.startsWith("tiedenwerk-family="))!.split("=")[1],
      );
      const familyId = JSON.parse(raw).state.family.id;
      await fetch("/api/timers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ family_id: familyId, label: timerLabel, duration_seconds: 2 }),
      });
    }, label);

    // Reload rather than waiting for the row to arrive over realtime. Realtime
    // works, but this stack subscribes to every table on one channel and its
    // server drops messages once a channel exceeds its per-second budget —
    // "MessagePerSecondRateLimitReached", which two boards driving each other
    // is enough to hit. A guard that fails when the message budget is tight is
    // measuring the socket, not the timer.
    await page.reload();
    await page.waitForSelector(".hero-block", { timeout: 20_000 });

    const widget = page.locator("main").getByText(label);
    await expect(widget).toBeVisible({ timeout: 10_000 });
    // Everything after this is scoped to that one row: "Time's up" belongs to
    // whichever timer ended, and the dashboard's install prompt has a close
    // button with the same accessible name as the dismiss control.
    // The banner above the page says it too (timer-banner-ui.spec.ts).
    const row = widget.locator("..");
    // It rings, and then it waits.
    await expect(row.getByText("Time's up")).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(3000);
    await expect(row.getByText("Time's up")).toBeVisible();

    await row.getByRole("button", { name: "Dismiss" }).click();
    await expect(page.getByText(label)).toHaveCount(0, { timeout: 10_000 });
  });
});
