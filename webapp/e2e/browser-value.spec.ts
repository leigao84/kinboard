import { test, expect } from "@playwright/test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { useBrowserValue, useHydrated } from "../src/hooks/use-browser-value";

/*
  useBrowserValue (hooks/use-browser-value.ts) replaced the
  useState(serverValue) + useEffect(() => setValue(read()), []) pair for values
  only the browser knows. Its promise is the server's value in the server's
  render, so the HTML matches what hydration renders first; a read that leaked
  into the server render would be a hydration mismatch on every page using it.
*/

test.describe("useBrowserValue", () => {
  test("the server's render gets the server value and never reads the browser", () => {
    let reads = 0;
    const read = () => {
      reads += 1;
      throw new Error("no window on the server");
    };
    function Probe() {
      return createElement("span", null, useBrowserValue(read, "server"));
    }
    expect(renderToString(createElement(Probe))).toBe("<span>server</span>");
    expect(reads).toBe(0);
  });

  test("useHydrated is false in the server's render", () => {
    function Probe() {
      return createElement("span", null, String(useHydrated()));
    }
    expect(renderToString(createElement(Probe))).toBe("<span>false</span>");
  });
});

/*
  react-hooks/set-state-in-effect is still off for the codebase (#713) and on
  for the files listed in SET_STATE_IN_EFFECT_CLEAN in eslint.config.mjs. A
  path there that no longer exists (a rename, a move) would quietly turn the
  guard off for that file: ESLint does not complain about a pattern that
  matches nothing.
*/
test.describe("set-state-in-effect clean list", () => {
  const config = readFileSync(join(__dirname, "..", "eslint.config.mjs"), "utf8");
  const block = config.match(/const SET_STATE_IN_EFFECT_CLEAN = \[([\s\S]*?)\];/);
  const files = block ? [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];

  test("lists files, each of which exists", () => {
    expect(files.length).toBeGreaterThan(0);
    const missing = files.filter((f) => !existsSync(join(__dirname, "..", f)));
    expect(missing).toEqual([]);
  });

  test("is sorted and has no duplicates, so a batch's additions merge cleanly", () => {
    expect(files).toEqual([...new Set(files)].sort());
  });

  test("turns the rule on for exactly those files", () => {
    expect(config).toMatch(
      /files: SET_STATE_IN_EFFECT_CLEAN,\s*rules: \{ "react-hooks\/set-state-in-effect": "error" \}/,
    );
  });
});
