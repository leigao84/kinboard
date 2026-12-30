import { test, expect } from "@playwright/test";
import { establishSession } from "./session";

/**
 * A device's stored family and device rows repair themselves.
 *
 * The family store (`tiedenwerk-family`) is written at sign-in and then
 * kept for as long as the session lives. #271 stopped /api/session/resume
 * from answering with `families(id, name)` and a `{ id, name }` device, but
 * that only changed what *future* resumes return: a device that had already
 * stored the partial rows kept them, so Settings went on drawing the family
 * card with the household's name and a blank where the code belongs, and a
 * wall panel stayed without `is_kiosk`.
 *
 * The periodic checks were already reading the database — the family check
 * every five minutes, the heartbeat every minute — but the family check
 * selected only `id`, so it confirmed the family existed and repaired nothing.
 * Both now read the whole row and write it back when the stored copy differs:
 * stored-rows-repair.spec.ts runs the hooks, this file a real browser.
 */

const FAMILY_CODE = process.env.FAMILY_CODE;

test.describe("against a running instance", () => {
  test.skip(!FAMILY_CODE, "needs FAMILY_CODE");

  test("a stored family without its code gets it back in Settings", async ({ page, context }) => {
    // A dev server builds each page and route on first use, and on a busy
    // machine the two visits below can each spend a minute doing that before
    // the family check even runs (traced: main-app.js alone took 9 s, the
    // check started 25 s after the page). The waits are long for that reason
    // only; without the repair the code never appears at all, however long.
    test.setTimeout(300_000);
    await establishSession(page, FAMILY_CODE!, "claude-store-heal");

    // Settings once with the store intact first: it builds the page on a
    // fresh dev server, and it shows the code is there to begin with, so its
    // absence later is the stored row's doing. With a 20 s wait and no
    // warm-up the test failed on a fresh server about one run in three, on
    // code from before and after the same changes alike, and passed on a warm one.
    await page.goto("/settings", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("family-join-code")).toHaveText(/^[A-Z0-9]{4,}$/, { timeout: 90_000 });

    // Rewrite the store cookie the way a pre-#271 resume left it: the
    // family as `{ id, name }`, the device as `{ id, name }`.
    const cookies = await context.cookies();
    const store = cookies.find((c) => c.name === "tiedenwerk-family");
    expect(store, "establishSession did not leave a store cookie").toBeTruthy();
    const parsed = JSON.parse(decodeURIComponent(store!.value)) as {
      state: { family: { id: string; name: string }; device: { id: string; name: string } };
      version: number;
    };
    const partial = {
      state: {
        family: { id: parsed.state.family.id, name: parsed.state.family.name },
        device: { id: parsed.state.device.id, name: parsed.state.device.name },
      },
      version: parsed.version,
    };
    await context.addCookies([
      { ...store!, value: encodeURIComponent(JSON.stringify(partial)) },
    ]);

    // The app replaces its own URL a moment after a load; WebKit can see that
    // land on top of this navigation ("interrupted by another navigation").
    // That says nothing about the store, so the navigation is made again.
    try {
      await page.goto("/settings", { waitUntil: "domcontentloaded" });
    } catch (err) {
      if (!/interrupted by another navigation/.test(String(err))) throw err;
      await page.waitForLoadState("domcontentloaded");
      await page.goto("/settings", { waitUntil: "domcontentloaded" });
    }

    await expect(
      page.getByTestId("family-join-code"),
      "the family code never came back — the stored family was not repaired",
    ).toHaveText(/^[A-Z0-9]{4,}$/, { timeout: 90_000 });

    // And the cookie itself was repaired, not just the screen.
    await expect
      .poll(async () => {
        const c = (await context.cookies()).find((x) => x.name === "tiedenwerk-family");
        const s = JSON.parse(decodeURIComponent(c!.value)) as {
          state: { family: Record<string, unknown>; device: Record<string, unknown> };
        };
        return {
          familyHasCode: typeof s.state.family.join_code === "string",
          deviceHasKiosk: "is_kiosk" in s.state.device,
        };
      }, { timeout: 60_000 })
      .toEqual({ familyHasCode: true, deviceHasKiosk: true });
  });
});
