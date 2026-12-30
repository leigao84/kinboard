import { test } from "@playwright/test";
import { killAnimations, setTheme, pinClockToSchoolDay, waitForReady, snap, expectAuthed, prepare, gotoRetry, SCREENSHOT_THEME } from "./helpers";

// A dev server compiles each route on its first visit.
test.describe.configure({ timeout: 180_000 });

test.beforeEach(async ({ page }) => {
  await pinClockToSchoolDay(page);
  await setTheme(page);
  await killAnimations(page);
  await prepare(page);
});

/**
 * Every portrait (1200×1920) page the wiki shows, by its image name. `light`:
 * the app stores (dist/tiedenwerk.yaml) and the Dashboard page show that one in
 * the light theme too.
 */
const ROUTES: Array<{ path: string; name: string; light?: true }> = [
  { path: "/",                             name: "dashboard-portrait", light: true },
  { path: "/calendar",                     name: "calendar-month-view", light: true },
  { path: "/shopping",                     name: "shopping-list-mixed", light: true },
  { path: "/recipes",                      name: "recipes-library" },
  { path: "/meals",                        name: "meals-week-board", light: true },
  { path: "/todos",                        name: "todos-overview", light: true },
  { path: "/notes",                        name: "notes-page" },
  { path: "/birthdays",                    name: "birthdays-year-ring" },
  { path: "/schedule",                     name: "schedule-week-grid" },
  { path: "/home-automation",              name: "home-automation-rooms" },
  { path: "/energy",                       name: "energy-flow-diagram" },
  { path: "/cameras",                      name: "cameras-grid" },
  { path: "/settings/people",              name: "settings-people" },
  { path: "/settings/devices",             name: "settings-devices" },
  { path: "/settings/google",              name: "settings-google" },
  { path: "/settings/homeassistant",       name: "settings-homeassistant" },
  { path: "/settings/homeassistant/rooms", name: "settings-homeassistant-rooms" },
  { path: "/settings/photos",              name: "settings-photos" },
  { path: "/settings/bring",               name: "settings-bring" },
  { path: "/settings/cameras",             name: "settings-cameras" },
  { path: "/settings/notifications",       name: "settings-notifications" },
  { path: "/settings/weather",             name: "settings-weather" },
  { path: "/settings/theme",               name: "settings-theme" },
];

const only = process.env.ROUTES ? new Set(process.env.ROUTES.split(",")) : null;

for (const r of ROUTES.filter((r) => (!only || only.has(r.name)) && (SCREENSHOT_THEME === "dark" || r.light))) {
  test(`${r.path} → ${r.name}.png`, async ({ page }) => {
    await gotoRetry(page, r.path);
    // a camera grid is pictures with a few labels
    await waitForReady(page, r.path === "/cameras" ? 20 : 60);
    await expectAuthed(page);
    await snap(page, r.name);
  });
}
