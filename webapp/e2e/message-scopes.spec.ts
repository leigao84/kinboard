import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { isDeepStrictEqual } from "node:util";
import { reach } from "./helpers/import-graph";
import { usedMessages } from "./helpers/used-messages";
import { deepMerge } from "../src/i18n/deep-merge";
import { idleScreenMessages, MESSAGE_SCOPES, rootMessages, scopeMessages, type MessageScopeName } from "../src/i18n/message-scopes";
import { SETTINGS_ENTRIES } from "../src/lib/settings-search/registry";

/**
 * A page carries only part of the translations (src/i18n/message-scopes.ts).
 * A missing one shows as its key, "settings.photos.addButton", on the screen,
 * and only on the pages that were not sent it. So: every message the code of
 * a page can ask for has to be in what its layouts provide.
 */
const ROOT = join(__dirname, "..");
type Messages = Record<string, unknown>;
const all = JSON.parse(readFileSync(join(ROOT, "messages/en.json"), "utf8")) as Messages;
const at = (messages: Messages, path: string): unknown =>
  path === "" ? messages : path.split(".").reduce<unknown>((m, key) => (m as Messages | undefined)?.[key], messages);

/** They look a message up by a key from the settings registry, checked on its own below. */
const BY_REGISTRY = ["src/app/settings/page.tsx", "src/components/settings/settings-search.tsx"];

/** Fetched with its own words by the wrapper in components/on-demand.tsx, on whatever page it comes up. */
const IDLE_SCREEN = "src/components/screensaver.tsx";

const app = (readdirSync(join(ROOT, "src/app"), { recursive: true }) as string[]).map((f) => f.replaceAll("\\", "/"));
const pages = app.filter((f) => f.endsWith("page.tsx"));
const scopeOf = (page: string): MessageScopeName | null => {
  const folder = page.split("/")[0];
  return folder in MESSAGE_SCOPES ? (folder as MessageScopeName) : null;
};
const provided = (scope: MessageScopeName | null) =>
  scope ? deepMerge(rootMessages(all), scopeMessages(all, scope)) : rootMessages(all);

function missing(entries: string[], messages: Messages): string[] {
  const out = new Set<string>();
  for (const entry of entries) {
    // With `import()`: what a page loads later reads the same provider.
    const start = entry.startsWith("src/") ? entry : `src/app/${entry}`;
    for (const file of reach(start, { dynamic: true, without: [IDLE_SCREEN] }).files) {
      for (const path of usedMessages(file)) {
        if (path === "" && BY_REGISTRY.includes(file)) continue;
        if (at(all, path) !== undefined && !isDeepStrictEqual(at(messages, path), at(all, path))) {
          out.add(`${entry}: ${path || "(any message)"} in ${file}`);
        }
      }
    }
  }
  return [...out];
}

test.describe("translations per page", () => {
  test("the shell gets every message it can show", () => {
    const shell = ["layout.tsx", "error.tsx", "not-found.tsx"];
    // The idle screen, drawn by the shell, comes with words of its own; every check here leaves it out but this one.
    const idle = deepMerge(rootMessages(all), idleScreenMessages(all));
    expect([...missing(shell, provided(null)), ...missing([IDLE_SCREEN], idle)]).toEqual([]);
  });

  test("every page gets every message it can show", () => {
    expect(pages.length).toBeGreaterThan(60);
    const out = pages.flatMap((page) => {
      const scope = scopeOf(page);
      const own = scope && app.includes(`${scope}/${scope}-shell.tsx`) ? [`${scope}/${scope}-shell.tsx`] : [];
      return missing([page, ...own], provided(scope));
    });
    expect([...new Set(out)]).toEqual([]);
  });

  test("the settings page's own list and search find every label", () => {
    const messages = provided("settings");
    const keys = SETTINGS_ENTRIES.flatMap((entry) => JSON.stringify(entry).match(/(?<=Key":")[^"]+/g) ?? []);
    expect(keys.length).toBeGreaterThan(150);
    expect(keys.filter((key) => at(all, key) !== undefined && at(messages, key) === undefined)).toEqual([]);
  });

  test("each scope is what its folder's layout asks for", () => {
    for (const scope of Object.keys(MESSAGE_SCOPES)) {
      const layout = readFileSync(join(ROOT, "src/app", scope, "layout.tsx"), "utf8");
      expect(layout, `${scope}/layout.tsx`).toContain(`<MessageScope scope="${scope}">`);
    }
  });

  test("the check sees what it is there for", () => {
    // Settings' translations with only the root's share provided.
    const seen = missing(["settings/photos/page.tsx", IDLE_SCREEN], provided(null)).join("\n");
    expect(seen).toMatch(/settings\.photos[^]*components\.screensaver/);
    expect(usedMessages("src/components/page-header.tsx")).toContain("settings.layoutBackLabel");
  });

  test("the share in every document stays small", () => {
    // As it is sent: a JSON string in an inline script. About 110 kB before the split, 46 kB after; raise it only on purpose.
    for (const locale of readdirSync(join(ROOT, "messages")).filter((f) => f.endsWith(".json"))) {
      const messages = JSON.parse(readFileSync(join(ROOT, "messages", locale), "utf8")) as Messages;
      const size = gzipSync(JSON.stringify(JSON.stringify(rootMessages(messages)))).length;
      expect(size, locale).toBeLessThan(50_000);
    }
  });
});
