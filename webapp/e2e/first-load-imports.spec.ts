import { test, expect } from "@playwright/test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { reach } from "./helpers/import-graph";
import { isNoNavPath, NO_NAV_PATHS } from "../src/lib/shell-paths";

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
  "src/components/home-assistant/opening-pin-dialog.tsx",
  "src/components/shell-extras.tsx",
  // The navigation comes with the pages that show it (components/with-navigation.tsx),
  // and with it every page's icon and the settings search.
  "src/components/mobile-nav.tsx",
  "src/components/desktop-nav.tsx",
  "src/lib/constants.ts",
  // Re-exports every hook of the app: import the one that is needed from its own file.
  "src/hooks/index.ts",
  // Reads the holiday rules; the pages that show dates fetch it with their country's.
  "date-holidays-parser",
];

test.describe("what every page imports", () => {
  for (const name of NOT_IN_THE_SHELL) {
    test(`the root layout does not import ${name}`, () => {
      expect(chainOf("src/app/layout.tsx", name)).toBeNull();
    });
  }

  test("Home draws no charts, so it does not import a charting library", () => {
    for (const name of ["recharts", "lightweight-charts"]) expect(chainOf("src/app/page.tsx", name)).toBeNull();
    // Fetched once the weather is on screen, for the tap on it.
    expect(chainOf("src/app/page.tsx", "src/components/widgets/weather-modal.tsx")).toBeNull();
    // Fetched once a player is on screen, for the tap on its library, its queue or its speakers.
    const { files } = reach("src/app/page.tsx", { dynamic: true });
    for (const name of ["browse-sheet", "music-picker", "music-queue", "speakers-dialog"].map((f) => `src/components/media/${f}.tsx`)) {
      expect(files).toContain(name);
      expect(chainOf("src/app/page.tsx", name)).toBeNull();
    }
  });

  test("a page with dates fetches one country's holiday rules after its first load, and no page brings them along", () => {
    const root = join(__dirname, "..");
    const pages = readdirSync(join(root, "src/app"), { recursive: true, encoding: "utf8" }).filter((file) => /(^|\/)page\.tsx$/.test(file));
    for (const page of pages) {
      const { files, packages } = reach(`src/app/${page}`);
      expect(files.filter((file) => file.startsWith("src/lib/holidays/data/countries/")), page).toEqual([]);
      expect(packages, page).not.toContain("date-holidays-parser");
    }
    const { files, packages } = reach("src/app/calendar/page.tsx", { dynamic: true });
    expect(files).toContain("src/lib/holidays/data/countries/DE.json");
    expect(packages).toContain("date-holidays-parser");
  });

  test("Home reads a day's lessons without the rules for editing and drawing the week", () => {
    for (const name of ["src/lib/timetable.ts", "src/lib/schedule-day.ts", "src/hooks/use-change-lesson.ts"]) {
      expect(chainOf("src/app/page.tsx", name)).toBeNull();
    }
    expect(chainOf("src/app/page.tsx", "src/lib/timetable-day.ts")).not.toBeNull();
  });

  test("the alarm banner and the ringing timer are in the first load, not fetched when they go off", () => {
    const { files } = reach("src/app/layout.tsx");
    expect(files).toContain("src/components/home-assistant/safety-banner.tsx");
    expect(files).toContain("src/components/timer-alarm.tsx");
  });

  test("every page has the navigation bars in its first load, but for the ones that never show them", () => {
    const root = join(__dirname, "..");
    const withoutBars: string[] = [];
    for (const file of readdirSync(join(root, "src/app"), { recursive: true, encoding: "utf8" })) {
      if (!/(^|\/)page\.tsx$/.test(file) || file === "tesla/page.tsx") continue; // /tesla only sends on to /vehicles
      const folders = dirname(file).split("/").filter((part) => part !== ".");
      const layouts = folders.map((_, i) => join("src/app", ...folders.slice(0, i + 1), "layout.tsx"));
      const loaded = [join("src/app", file), ...layouts.filter((layout) => existsSync(join(root, layout)))];
      if (!loaded.some((entry) => reach(entry).files.includes("src/components/with-navigation.tsx"))) withoutBars.push(`/${folders.join("/")}`);
    }
    expect(withoutBars).toContain("/setup/people");
    expect(withoutBars.filter((path) => !isNoNavPath(path)), "give its folder a layout.tsx with WithNavigation").toEqual([]);
    // And the other way round: one of these pages with the bars in its load has lost what this is for.
    expect(NO_NAV_PATHS.filter((path) => !withoutBars.includes(path))).toEqual([]);
  });

  test("the shopping app, joining and setup leave the settings search, every hook and every icon alone", () => {
    for (const page of ["einkaufen", "join", "setup"]) {
      for (const name of ["src/lib/constants.ts", "src/hooks/index.ts"]) expect(chainOf(`src/app/${page}/page.tsx`, name), page).toBeNull();
    }
  });

  test("the shopping app fetches its menu, the item sheet and the scanner after the list", () => {
    const { files } = reach("src/app/einkaufen/page.tsx", { dynamic: true });
    for (const name of ["ui/dropdown-menu", "shopping/shopping-item-sheet", "shopping/barcode-scanner-dialog"].map((f) => `src/components/${f}.tsx`)) {
      expect(files).toContain(name);
      expect(chainOf("src/app/einkaufen/page.tsx", name)).toBeNull();
    }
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
