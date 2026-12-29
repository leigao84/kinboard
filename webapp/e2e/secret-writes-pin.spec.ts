import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { handlersCallingUnconditionally, handlersWhere } from "./helpers/route-source";

/**
 * Every route handler that stores or deletes a credential asks for the
 * settings PIN, or says here why it doesn't. PUT and DELETE /api/settings
 * asked while the routes made for one connection each did not, and nothing
 * compared them. What the check does is in connection-pin-live.spec.ts.
 */

const WRITES =
  /\b(?:upsertSecrets|deleteSecrets|saveCaldavCredentials|deleteCaldavCredentials|setSettingsPin|setSettingsPinIfAbsent)\s*\(/;
const CHECK = /\brequireSettingsUnlock\s*\(/;

/** `route#METHOD` -> why it writes one without that call. */
const WITHOUT: Record<string, string> = {
  "pin/route.ts#POST": "the PIN itself: verify needs none, changing or removing it does (settings-pin.spec.ts)",
  "oauth/consent/route.ts#POST": "sets a first PIN only where the family has none, or checks the PIN it is given",
};

const ROOT = join(__dirname, "..", "src", "app", "api");
function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? routes(full) : entry === "route.ts" ? [full] : [];
  });
}

test("a handler that writes a credential needs the settings PIN", () => {
  const open: string[] = [];
  let writers = 0;
  for (const file of routes(ROOT)) {
    const source = readFileSync(file, "utf8");
    const checked = handlersCallingUnconditionally(source, CHECK);
    const writes = handlersWhere(source, (v, r) => WRITES.test(v.code.slice(r.start, r.end)));
    for (const h of writes) {
      if (!h.ok) continue;
      writers++;
      if (!checked.find((c) => c.method === h.method)?.ok) open.push(`${relative(ROOT, file)}#${h.method}`);
    }
  }
  expect(writers).toBeGreaterThan(8);
  // Both ways: a new gap has to be argued here, and an entry that no longer applies goes.
  expect(open.sort()).toEqual(Object.keys(WITHOUT).sort());
});
