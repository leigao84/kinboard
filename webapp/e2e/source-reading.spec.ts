import { test, expect } from "@playwright/test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { countSourceAssertions } from "./helpers/source-assertions";

// architecture rule: a spec that reads the app's source says which rule needs that (README.md, "Writing a spec").

/**
 * Matching the source proves a line is there, not that it works, and it
 * breaks when somebody moves the line. For behaviour, call the function or
 * render the page. A rule about every file does need reading them; its spec
 * says so in a comment starting `// architecture rule:`.
 *
 * source-reading-specs.json lists the specs from before this was checked, each
 * with how many of its assertions look at the source as text. Both only go
 * down: a new spec is never added, and a number is only ever lowered.
 */
const MARKER = /^\s*\/\/ architecture rule: \S/m;
const LISTED = JSON.parse(readFileSync(join(__dirname, "source-reading-specs.json"), "utf8")) as Record<string, number>;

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
    unmarked.filter((f) => !(f in LISTED)),
    "call the function or render the page instead; for a rule about the code itself, start with `// architecture rule: …`",
  ).toEqual([]);
});

test("the list of older ones only gets shorter", () => {
  const names = Object.keys(LISTED);
  expect(names.filter((f) => !unmarked.includes(f)), "no longer needed: take it off source-reading-specs.json").toEqual([]);
  expect(names).toEqual([...names].sort());
});

test("no older spec gets more assertions on source text, and one that loses some is held to fewer", () => {
  const listed = unmarked.filter((f) => f in LISTED);
  const counted = countSourceAssertions(listed.map((f) => join(__dirname, f)));
  const now = Object.fromEntries(listed.map((f) => [f, counted.get(join(__dirname, f))!]));
  const differ = (wrong: (f: string) => boolean) => listed.filter(wrong).map((f) => `${f}: ${LISTED[f]} listed, ${now[f]} found`);
  expect(differ((f) => now[f] > LISTED[f]), "assert what the code does instead (README.md, \"Writing a spec\")").toEqual([]);
  expect(differ((f) => now[f] < LISTED[f]), "thank you: lower the number in source-reading-specs.json").toEqual([]);
});

test("an assertion counts when what it looks at came out of a file under src/, by whatever way", () => {
  const dir = mkdtempSync(join(tmpdir(), "source-assertions-"));
  const count = (code: string) => {
    const file = join(dir, "one.spec.ts");
    writeFileSync(file, code);
    return countSourceAssertions([file]).get(file);
  };
  try {
    expect(count('expect(readFileSync("src/lib/x.ts", "utf8")).toContain("a")')).toBe(1);
    expect(count('const page = readFileSync(join(__dirname, "..", "src", "app"), "utf8"); const body = page.slice(3); expect(body.length).toBe(1); expect.soft(body).toBe(2)')).toBe(2);
    expect(count('const read = (f: string) => readFileSync(join(ROOT, f), "utf8"); for (const s of [read("lib/x.ts")]) expect(s).toBe("")')).toBe(1);
    expect(count('function read(f) { return readFileSync(`${root}/src/${f}`); } let s; s = read("x"); expect(s).toBe("")')).toBe(1);
    expect(count('import { routeSource } from "./helpers/route-source"; expect(routeSource("x")).toBe("")')).toBe(1);
    // Another file, the module itself, a path alone, or a name that is somebody else's.
    expect(count('const sql = readFileSync("docker/x.sql", "utf8"); expect(sql).toBe("")')).toBe(0);
    expect(count('const { x } = require("../src/lib/x"); const m = readFileSync("messages/en.json"); expect(x(m)).toBe("")')).toBe(0);
    expect(count('expect("src/lib/x.ts").toBe("")')).toBe(0);
    expect(count('const f = () => { const s = readFileSync("src/x.ts"); return 1; }; test(() => { const s = 2; expect(s).toBe(2); })')).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
