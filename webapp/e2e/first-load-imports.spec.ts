import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { reach } from "./helpers/import-graph";

/**
 * What the root layout imports is on every page: the join screen, a phone in
 * the supermarket, a Raspberry Pi on the wall. One static import of the
 * detail sheet once put two charting libraries there. The build's real sizes
 * are checked in CI (scripts/ci/check-first-load-js.mjs); this names the
 * import that did it, without a build.
 */
const chainOf = (entry: string, name: string) => reach(entry).chain(name)?.join("\n  > ") ?? null;

/** Large, and only for the pages that draw with them. */
const NOT_IN_THE_SHELL = [
  "recharts",
  "lightweight-charts",
  "react-grid-layout",
  // Fetched after the first load: components/on-demand.tsx.
  "src/components/screensaver.tsx",
  "src/components/camera-takeover.tsx",
  "src/components/assistant-action-prompt.tsx",
  "src/components/home-assistant/entity-detail-sheet.tsx",
  // Every country's holiday rules, 35 kB gzipped: for the pages that show dates.
  "src/lib/holidays/data/holidays.json",
];

test.describe("what every page imports", () => {
  for (const name of NOT_IN_THE_SHELL) {
    test(`the root layout does not import ${name}`, () => {
      expect(chainOf("src/app/layout.tsx", name)).toBeNull();
    });
  }

  test("Home draws no charts, so it does not import a charting library", () => {
    for (const name of ["recharts", "lightweight-charts"]) expect(chainOf("src/app/page.tsx", name)).toBeNull();
  });

  test("the alarm banner and the ringing timer are in the first load, not fetched when they go off", () => {
    const { files } = reach("src/app/layout.tsx");
    expect(files).toContain("src/components/home-assistant/safety-banner.tsx");
    expect(files).toContain("src/components/timer-alarm.tsx");
  });

  test("no page that is browser code imports the server's database client or its secrets", () => {
    // Turbopack swaps node:crypto for a browser copy without a word, so the build stays green.
    const root = join(__dirname, "..");
    const pages = readdirSync(join(root, "src/app"), { recursive: true, encoding: "utf8" })
      .filter((file) => /(^|\/)page\.tsx$/.test(file))
      .map((file) => `src/app/${file}`)
      .filter((file) => /^\s*["']use client["']/.test(readFileSync(join(root, file), "utf8")));
    expect(pages).toContain("src/app/calendar/page.tsx");
    for (const page of pages) {
      const graph = reach(page, { dynamic: true });
      for (const name of ["src/lib/db/server.ts", "src/lib/env.ts", "node:crypto"]) {
        expect(graph.chain(name)?.join("\n  > ") ?? null, page).toBeNull();
      }
    }
  });

  test("the check sees an import that is there", () => {
    expect(chainOf("src/app/home-automation/page.tsx", "recharts")).toContain("mini-chart.tsx");
    expect(reach("src/app/layout.tsx", { dynamic: true }).files).toContain("src/components/screensaver.tsx");
  });

  test("the Google crons load the Google client only for a family that has connected Google", () => {
    for (const route of ["google-sync", "google-contacts"]) {
      expect(chainOf(`src/app/api/cron/${route}/route.ts`, "@googleapis/calendar"), route).toBeNull();
    }
    // The package with every Google API in it.
    for (const file of ["src/lib/google-apis.ts", "src/app/api/mcp/route.ts"]) expect(reach(file, { dynamic: true }).packages).not.toContain("googleapis");
  });
});
