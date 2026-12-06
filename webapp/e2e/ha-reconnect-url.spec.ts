import { test, expect } from "@playwright/test";
import { establishSession } from "./session";

/*
  Settings -> Home Assistant, when Home Assistant has rejected the saved token:
  the Connect dialog fills in the saved address so only the token has to be
  pasted again. That fill-in used to be an effect re-run whenever the field
  was empty, so clearing the field put the address straight back and it
  could not be emptied or retyped from scratch.

  Home Assistant itself is stubbed: the saved settings, and a 401 from the
  live probe.
*/

const FAMILY_CODE = process.env.FAMILY_CODE;
const SAVED_URL = "http://ha.example.test:8123";

test.describe("Home Assistant reconnect", () => {
  test.skip(!FAMILY_CODE, "needs FAMILY_CODE");
  // The PWA service worker answers fetches before page.route sees them.
  test.use({ serviceWorkers: "block" });

  test("the saved address is filled in once, and the field can be emptied", async ({ page }) => {
    test.setTimeout(120_000);
    let settingsHits = 0;
    let probeHits = 0;
    await page.route("**/api/settings?*key=home_assistant*", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      settingsHits++;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ value: { url: SAVED_URL, access_token: "rejected", dashboards: [] } }),
      });
    });
    await page.route("**/api/homeassistant?*", async (route) => {
      probeHits++;
      await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "unauthorized" }) });
    });

    await establishSession(page, FAMILY_CODE!, "ha-reconnect-url");
    await page.goto("/settings/homeassistant", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Connect to Home Assistant" }).click({ timeout: 60_000 });

    const field = page.getByRole("dialog").locator("#url");
    await expect(field).toHaveValue(SAVED_URL);
    await field.fill("");
    // Long enough for any re-render to have put it back.
    await page.waitForTimeout(1000);
    await expect(field).toHaveValue("");
    await field.fill("http://new-ha.example.test:8123");
    await expect(field).toHaveValue("http://new-ha.example.test:8123");

    expect(settingsHits).toBeGreaterThan(0);
    expect(probeHits).toBeGreaterThan(0);
  });
});
