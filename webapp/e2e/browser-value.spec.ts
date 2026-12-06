import { test, expect } from "@playwright/test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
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
  react-hooks/set-state-in-effect is on for the whole codebase (#713), at the
  "error" eslint-config-next gives it. Two ways it could quietly come off
  again: an entry in eslint.config.mjs switching it off, and a disable comment that
  waves a site through without saying why. An effect that really works with
  something outside React may keep its setState, but the line says what that
  something is.
*/
test.describe("set-state-in-effect", () => {
  const root = join(__dirname, "..");
  const config = readFileSync(join(root, "eslint.config.mjs"), "utf8");

  test("is not switched off or down in eslint.config.mjs", () => {
    expect(config).not.toMatch(/"react-hooks\/set-state-in-effect":\s*"(off|warn)"/);
    expect(config).not.toMatch(/"react-hooks\/set-state-in-effect":\s*[01]\b/);
  });

  test("every disable of it says why", () => {
    const bare: string[] = [];
    let seen = 0;
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name)) {
          readFileSync(path, "utf8")
            .split("\n")
            .forEach((line, i) => {
              if (!/eslint-disable(-next-line|-line)?\b.*react-hooks\/set-state-in-effect/.test(line)) return;
              seen += 1;
              const reason = line.split(/\s--\s/)[1]?.trim() ?? "";
              if (reason.length < 20) bare.push(`${relative(root, path)}:${i + 1}`);
            });
        }
      }
    };
    walk(join(root, "src"));
    expect(seen, "the scan finds the disables there are").toBeGreaterThan(0);
    expect(bare).toEqual([]);
  });
});
