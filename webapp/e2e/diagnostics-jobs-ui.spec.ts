import { test, expect } from "@playwright/test";
import { establishSession } from "./session";

/**
 * Settings → About → Diagnostics names the scheduled jobs that have not
 * succeeded lately (/api/jobs, lib/job-runs.ts). The answer is stubbed: which
 * jobs those are is job-runs.spec.ts's.
 */
const FAMILY_CODE = process.env.FAMILY_CODE;
test.skip(!FAMILY_CODE, "needs FAMILY_CODE: a running stack");
test.use({ serviceWorkers: "block" });

for (const [overdue, text] of [[["google-sync", "sync-caldav"], "google-sync, sync-caldav"], [[], "OK"], [null, "—"]] as const) {
  test(`overdue ${JSON.stringify(overdue)} reads "${text}"`, async ({ page }) => {
    test.setTimeout(120_000);
    let hits = 0;
    await page.route("**/api/jobs", (route) => {
      hits++;
      return route.fulfill({ json: { overdue } });
    });
    await establishSession(page, FAMILY_CODE!, `claude-jobs-${test.info().project.name}`);
    await page.goto("/settings#about", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("diagnostics-jobs")).toContainText(text, { timeout: 60_000 });
    expect(hits).toBeGreaterThan(0);
  });
}
