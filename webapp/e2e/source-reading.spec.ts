import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

// architecture rule: a spec that reads the app's source says which rule needs that (README.md, "Writing a spec").

/**
 * Matching the source proves a line is there, not that it works, and it
 * breaks when somebody moves the line. For behaviour, call the function or
 * render the page. A rule about every file does need reading them; its spec
 * says so in a comment starting `// architecture rule:`.
 *
 * source-reading-specs.json lists the specs from before this was checked. It
 * only gets shorter: a new spec is never added to it.
 */
const MARKER = /^\s*\/\/ architecture rule: \S/m;
const LISTED = JSON.parse(readFileSync(join(__dirname, "source-reading-specs.json"), "utf8")) as string[];

/** Whether a spec reads files and names one under src/ other than to import it. */
function readsSource(spec: string): boolean {
  const code = spec
    .replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/[^\n]*/g, "$1")
    .replace(/\b(?:from|import)\s*["'][^"'\n]+["']|\b(?:import|require)\s*\(\s*["'`][^"'`\n]+["'`]\s*\)/g, "");
  if (!/\b(?:readFileSync|readdirSync|readFile|readdir)\b/.test(code)) return false;
  return /["'`](?:[^"'`\n]*\/)?src(?:\/[^"'`\n]*)?["'`]/.test(code);
}

const specs = readdirSync(__dirname).filter((f) => f.endsWith(".spec.ts") && f !== basename(__filename));
const unmarked = specs.filter((f) => {
  const text = readFileSync(join(__dirname, f), "utf8");
  return readsSource(text) && !MARKER.test(text);
});

test("a new spec that reads src/ says which rule needs it", () => {
  expect(specs.length).toBeGreaterThan(700);
  expect(
    unmarked.filter((f) => !LISTED.includes(f)),
    "call the function or render the page instead; for a rule about the code itself, start with `// architecture rule: …`",
  ).toEqual([]);
});

test("the list of older ones only gets shorter", () => {
  expect(LISTED.filter((f) => !unmarked.includes(f)), "no longer needed: take it off source-reading-specs.json").toEqual([]);
  expect(LISTED).toEqual([...new Set(LISTED)].sort());
});

test("reading a file under src/ counts, importing one or reading another file does not", () => {
  const fs = 'import { readFileSync } from "node:fs";\n';
  expect(readsSource(`${fs}readFileSync("src/app/page.tsx", "utf8")`)).toBe(true);
  expect(readsSource(`${fs}readFileSync(join(__dirname, "..", "src", "app"), "utf8")`)).toBe(true);
  expect(readsSource(`${fs}readFileSync(\`\${root}/../src/lib/x.ts\`)`)).toBe(true);
  expect(readsSource(`${fs}import { x } from "../src/lib/x";\nreadFileSync("messages/en.json")`)).toBe(false);
  expect(readsSource(`${fs}// like "src/lib/x.ts"\nrequire("../src/lib/x"); readFileSync(tmp)`)).toBe(false);
  expect(readsSource('expect(path).toBe("src/lib/x.ts")')).toBe(false);
});
