import { expect, test } from "@playwright/test";
import { createThrowawayFamily, deleteThrowawayFamily, gotoAfterJoin } from "./throwaway-family";

/**
 * Settings → Delete family, when the server wants the PIN first: the PIN
 * screen comes back, and nothing says the deletion failed. The server's side
 * is server-side-pin-live.spec.ts.
 *
 * In a family of its own, so a request that slipped past the stub could only
 * ever remove that one.
 */
test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");
test.use({ serviceWorkers: "block", locale: "en-US" });

test("pin_required on Delete family puts the PIN screen back up, without an error", async ({ page }, info) => {
  test.setTimeout(180_000);
  const name = `claude-delete-pin-${info.project.name}-${Date.now()}`;
  await page.goto("/join", { waitUntil: "domcontentloaded" });
  const id = await createThrowawayFamily(page, name);
  try {
    let refused = 0;
    // The PIN was set on another device while this screen was open.
    await page.route("**/api/family", (route) => {
      if (route.request().method() !== "DELETE") return route.continue();
      refused++;
      return route.fulfill({ status: 403, json: { error: "pin_required" } });
    });
    await page.route("**/api/pin?*", (route) => route.fulfill({ json: { set: refused > 0 } }));

    await gotoAfterJoin(page, "/settings#pin");
    const open = page.getByRole("button", { name: "Delete family…" });
    await expect(open).toBeVisible({ timeout: 60_000 });
    await open.click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("textbox").fill(name);
    await dialog.getByRole("button").last().click();

    // Said only when the page asks for the PIN screen itself (relockSettings):
    // the four boxes alone would also come from a refetched PIN status.
    await expect(page.getByText("Enter the settings PIN again to make this change.")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('input[data-pin-digit]')).toHaveCount(4);
    expect(refused).toBe(1);
    await expect(page.getByText("Could not delete the family")).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  } finally {
    await page.unroute("**/api/family");
    await deleteThrowawayFamily(page, id, name);
  }
});
