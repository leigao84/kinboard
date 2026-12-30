import { test, expect } from "@playwright/test";
import { createElement } from "react";
import { isUnlocked, grantUnlock, renewUnlock, clearUnlock, isSettingsPath, UNLOCK_TTL_MS } from "../src/lib/pin-session";
import { useFamilyStore } from "../src/stores/family-store";
import { appProbe, type AppProbe } from "./helpers/hook-probe";
import { FAMILY as TABLE_FAMILY, withTableDb } from "./helpers/table-db";

/**
 * The settings PIN stopped being asked after the first time.
 *
 * `PinGuard` wrote a bare `"unlocked"` marker into `sessionStorage` on success
 * and never removed it. `sessionStorage` lives for the life of the *tab*, and a
 * kiosk's tab is never closed — so on the one device the PIN actually protects,
 * a wall tablet anybody in the house can walk up to, it was asked once and then
 * never again. Measured against the running app before the fix:
 *
 *   1. first visit            prompted=true   marker=null
 *      (entered the PIN)  ->  marker="unlocked"
 *   2. back home, then in     prompted=false  marker="unlocked"
 *   3. after wandering        prompted=false  marker="unlocked"
 *   4. new tab                prompted=true   marker=null
 *
 * Step 4 is why it looked fine: every ordinary browser test opens a new tab.
 *
 * The unlock now carries a family and a timestamp, and lapses two ways — on
 * leaving Settings, and after an idle window.
 */

// The module reads `sessionStorage`, which does not exist in the test runner.
// A minimal stand-in is enough: these functions only get, set and remove.
class MemoryStorage {
  private store = new Map<string, string>();
  getItem(k: string) { return this.store.has(k) ? this.store.get(k)! : null; }
  setItem(k: string, v: string) { this.store.set(k, v); }
  removeItem(k: string) { this.store.delete(k); }
}

//
// Both globals go again after each test. A Playwright worker runs many spec
// files one after another in the same process, and a `window` left behind
// makes every later file in that worker look like a browser: the Supabase
// browser client then reads `window.location.origin` and throws, which is
// how unfiltered-write-guard.spec.ts failed only when it happened to land in
// the same worker after this file.
const g = globalThis as unknown as { window?: unknown; sessionStorage?: unknown };
const hadWindow = "window" in g;
const hadSessionStorage = "sessionStorage" in g;
const priorWindow = g.window;
const priorSessionStorage = g.sessionStorage;

test.beforeEach(() => {
  g.window = globalThis;
  g.sessionStorage = new MemoryStorage();
});

test.afterEach(() => {
  if (hadWindow) g.window = priorWindow;
  else delete g.window;
  if (hadSessionStorage) g.sessionStorage = priorSessionStorage;
  else delete g.sessionStorage;
});

const FAMILY = "fam-1";
const OTHER = "fam-2";

test.describe("the unlock", () => {
  test("is not granted until the PIN is entered", () => {
    expect(isUnlocked(FAMILY)).toBe(false);
  });

  test("holds for the idle window and then lapses", () => {
    const t0 = 1_000_000;
    grantUnlock(FAMILY, t0);
    expect(isUnlocked(FAMILY, t0)).toBe(true);
    expect(isUnlocked(FAMILY, t0 + UNLOCK_TTL_MS - 1)).toBe(true);
    // This is the whole bug: before, this was still true.
    expect(isUnlocked(FAMILY, t0 + UNLOCK_TTL_MS)).toBe(false);
    expect(isUnlocked(FAMILY, t0 + UNLOCK_TTL_MS * 100)).toBe(false);
  });

  test("lasts while the screen is in use: each touch starts the window again", () => {
    let now = 1_000_000;
    grantUnlock(FAMILY, now);
    for (let i = 0; i < 6; i++) {
      now += UNLOCK_TTL_MS - 1000;
      expect(renewUnlock(FAMILY, now)).toBe(true);
    }
    expect(isUnlocked(FAMILY, now + UNLOCK_TTL_MS - 1)).toBe(true);
    // Untouched, it lapses all the same.
    expect(isUnlocked(FAMILY, now + UNLOCK_TTL_MS)).toBe(false);
  });

  test("is not brought back by a touch after it lapsed, nor started by one", () => {
    expect(renewUnlock(FAMILY, 1_000_000)).toBe(false);
    grantUnlock(FAMILY, 1_000_000);
    expect(renewUnlock(OTHER, 1_000_001)).toBe(false);
    expect(renewUnlock(FAMILY, 1_000_000 + UNLOCK_TTL_MS)).toBe(false);
    expect(isUnlocked(FAMILY, 1_000_000 + UNLOCK_TTL_MS)).toBe(false);
  });

  test("does not survive a clock that jumps backwards", () => {
    // A wall panel correcting its time by NTP must not read as freshly unlocked.
    const t0 = 1_000_000;
    grantUnlock(FAMILY, t0);
    expect(isUnlocked(FAMILY, t0 - 60_000)).toBe(false);
  });

  test("belongs to one family", () => {
    grantUnlock(FAMILY, 1_000_000);
    expect(isUnlocked(OTHER, 1_000_000)).toBe(false);
  });

  test("is dropped by clearUnlock", () => {
    grantUnlock(FAMILY, 1_000_000);
    clearUnlock();
    expect(isUnlocked(FAMILY, 1_000_000)).toBe(false);
  });

  test("needs a family at all", () => {
    grantUnlock(FAMILY, 1_000_000);
    expect(isUnlocked(undefined, 1_000_000)).toBe(false);
  });
});

test.describe("the old marker", () => {
  test("does not count as an unlock", () => {
    // An instance upgrading mid-session has the bare string sitting there. An
    // unlock whose age cannot be read is treated as no unlock, so it re-prompts
    // once. That is the safe direction, and the only one available.
    sessionStorage.setItem("tiedenwerk_settings_unlock", "unlocked");
    expect(isUnlocked(FAMILY, 1_000_000)).toBe(false);
  });

  test("neither does anything else unreadable", () => {
    for (const junk of ["", "{}", "null", "[]", '{"familyId":"fam-1"}', '{"at":123}', "not json"]) {
      sessionStorage.setItem("tiedenwerk_settings_unlock", junk);
      expect(isUnlocked(FAMILY, 1_000_000), `"${junk}" should not unlock`).toBe(false);
    }
  });
});

test.describe("leaving Settings", () => {
  test("only paths inside Settings keep the unlock", () => {
    expect(isSettingsPath("/settings")).toBe(true);
    expect(isSettingsPath("/settings/people")).toBe(true);
    expect(isSettingsPath("/settings/photos/icloud")).toBe(true);
    expect(isSettingsPath("/")).toBe(false);
    expect(isSettingsPath("/calendar")).toBe(false);
    // Must not match a path that merely starts with the same letters.
    expect(isSettingsPath("/settings-export")).toBe(false);
    expect(isSettingsPath("/settingsomething")).toBe(false);
  });

  test.describe("in the app", () => {
    const db = withTableDb();
    let app: AppProbe;
    test.beforeEach(async () => {
      app = await appProbe(db);
      db.elsewhere = () => Response.json({ set: true }, { status: 200 });
    });
    test.afterEach(() => app.close());

    test("walking out of Settings ends the unlock, moving around inside does not", async () => {
      // Signed out, the app shows no page: what is left is what lives as long as the app does.
      useFamilyStore.setState({ family: null, device: null });
      const { Providers } = require("../src/app/providers") as typeof import("../src/app/providers");
      const log = console.log;
      console.log = () => undefined;
      try {
        grantUnlock(TABLE_FAMILY);
        for (const [path, open] of [["/settings", true], ["/settings/people", true], ["/calendar", false], ["/settings", false]] as const) {
          await app.show(createElement(Providers, null, null), path);
          expect(isUnlocked(TABLE_FAMILY), path).toBe(open);
        }
      } finally {
        console.log = log;
      }
    });

    test("the guard itself does not end it when it is taken down", async () => {
      // In development StrictMode mounts, unmounts and mounts again: a guard that cleared
      // the unlock on the way out would drop it right after it was granted.
      const { PinGuard } = require("../src/components/pin-guard") as typeof import("../src/components/pin-guard");
      grantUnlock(TABLE_FAMILY);
      await app.show(createElement(PinGuard, null, createElement("p", null, "the settings")), "/settings");
      await app.until(() => app.text().includes("the settings"));
      await app.show(null, "/settings");
      expect(isUnlocked(TABLE_FAMILY)).toBe(true);
    });
  });
});
