import { expect, test } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { splitSpecs } from "./spec-projects";
import { BLOCKING_CHROMIUM, BLOCKING_SERIAL, CI_LISTS, FIRST_RUN, NOT_ON_THE_CI_STACK, ON_NEXT_DEV, QUARANTINE, WEBKIT, aheadOf, ciList, ciPart, quarantinePattern, readsTheStack, shardOf, stackSpecs, type SpecFile } from "./ci-stack";

/**
 * The stack jobs in .github/workflows/e2e.yml run what e2e/ci-stack.ts works
 * out, so a new spec runs there without anybody adding it to a list: in the
 * extended jobs unless a list names it. These checks keep it that way: the
 * workflow asks the script instead of naming specs, no job may fail without
 * failing the run, every stack spec is in exactly one place or in the
 * opt-out list with a reason, and the lists name only specs that
 * exist.
 */

const E2E = __dirname;
const WORKFLOW = join(E2E, "..", "..", ".github", "workflows", "e2e.yml");
const split = splitSpecs(E2E);
const spec = (f: string, browser: boolean): SpecFile =>
  ({ name: basename(f), browser, source: readFileSync(f, "utf8"), stack: readsTheStack(f, E2E) });
const specs: SpecFile[] = [...split.unit.map((f) => spec(f, false)), ...[...split.browser.keys()].map((f) => spec(f, true))];
const browser = new Set(specs.filter((s) => s.browser).map((s) => s.name));

/** The workflow's shell lines, comments left out. */
function runLines(workflow: string): string[] {
  return workflow.split("\n").filter((l) => !/^\s*#/.test(l));
}

/** Spec files a workflow names by hand on a line that runs something. */
function handNamedSpecs(workflow: string): string[] {
  return runLines(workflow).flatMap((l) => [...l.matchAll(/\be2e\/[\w.-]+\.spec\.ts\b/g)].map((m) => m[0]));
}

const list = (l: (typeof CI_LISTS)[number]) => new Set(ciList(l, specs));
const blocking = new Set([...BLOCKING_SERIAL, ...BLOCKING_CHROMIUM]);
const extended = new Set([...list("extended"), ...list("extended-serial")]);
const devServer = new Set([...FIRST_RUN, ...ON_NEXT_DEV]);

test("every browser spec runs in one place or is opted out with a reason, never two of these", () => {
  for (const n of browser) {
    const where = [blocking.has(n) && "blocking", extended.has(n) && "extended", devServer.has(n) && "dev server", n in NOT_ON_THE_CI_STACK && "opted out"].filter(Boolean);
    expect(where, n).toHaveLength(1);
  }
});

test("the hand-written lists name specs that exist, none opted out, a migration spec only in the serial one", () => {
  for (const n of [...BLOCKING_SERIAL, ...BLOCKING_CHROMIUM, ...FIRST_RUN, ...ON_NEXT_DEV]) {
    expect(existsSync(join(E2E, n)), `${n} is on a list but does not exist`).toBe(true);
    expect(n in NOT_ON_THE_CI_STACK, `${n} is on a list and opted out`).toBe(false);
  }
  const migrations = stackSpecs("serial", specs);
  expect(BLOCKING_CHROMIUM.filter((n) => migrations.includes(n))).toEqual([]);
  expect(BLOCKING_SERIAL.filter((n) => BLOCKING_CHROMIUM.includes(n))).toEqual([]);
});

test("every unit spec that reads the stack runs in exactly one tier, migrations one at a time", () => {
  for (const s of specs.filter((x) => !x.browser && x.stack)) {
    expect([blocking.has(s.name), extended.has(s.name)].filter(Boolean), s.name).toHaveLength(1);
  }
  const ran = new Set([...blocking, ...extended]);
  // The ones the old hand-written list ran with a stack are among them.
  for (const name of ["pocket-money-live.spec.ts", "event-search-live.spec.ts", "notification-area-db.spec.ts", "todo-turns-db.spec.ts", "family-delete-db.spec.ts"]) {
    expect(ran.has(name), name).toBe(true);
  }
  // A migration spec is never in a parallel list: that race is what the one-at-a-time steps exist for.
  const serial = stackSpecs("serial", specs);
  expect(serial.filter((n) => list("extended").has(n) || BLOCKING_CHROMIUM.includes(n))).toEqual([]);
  expect(serial.every((n) => BLOCKING_SERIAL.includes(n) || list("extended-serial").has(n))).toBe(true);
  expect(serial).toEqual(expect.arrayContaining(["creatures-migration.spec.ts", "rooms-migration.spec.ts"]));
});

test("the opt-out and WebKit lists name browser specs that exist, each opt-out with its reason", () => {
  for (const [name, reason] of Object.entries(NOT_ON_THE_CI_STACK)) {
    expect(existsSync(join(E2E, name)), `${name} is opted out but does not exist`).toBe(true);
    expect(browser.has(name), `${name} is a unit spec: unit specs skip themselves, they are never opted out`).toBe(true);
    expect(reason.length, `${name} needs a reason`).toBeGreaterThan(20);
  }
  for (const name of WEBKIT) {
    expect(browser.has(name), `${name} is in WEBKIT but is not a browser spec that exists`).toBe(true);
    expect(name in NOT_ON_THE_CI_STACK, `${name} is in WEBKIT and opted out`).toBe(false);
  }
});

test("every WebKit spec blocks in Chromium as well, and the wall-screen room layout blocks in both engines", () => {
  // A layout checked only in WebKit, or one that reports in Chromium and never
  // fails there, is half a guard: each engine has hidden a layout bug the other passed.
  expect(WEBKIT.filter((n) => !BLOCKING_CHROMIUM.includes(n))).toEqual([]);
  expect(list("webkit").has("home-automation-layout-wall.spec.ts")).toBe(true);
  expect(list("chromium").has("home-automation-layout-wall.spec.ts")).toBe(true);
  expect(extended.has("home-automation-layout-wall.spec.ts")).toBe(false);
});

test("each quarantined test is in a spec the stack jobs run, says what it showed, and is tracked in an issue", () => {
  const inAJob = new Set(CI_LISTS.flatMap((l) => ciList(l, specs)));
  for (const q of QUARANTINE) {
    expect(inAJob.has(q.spec), q.spec).toBe(true);
    // One of the spec's titles, whose ${…} stand for anything (a title may be built in a loop).
    const titles = [...readFileSync(join(E2E, q.spec), "utf8").matchAll(/\btest\((["'`])(.*?)\1, /g)].map(
      (m) => new RegExp(`^${m[2].split(/\$\{[^}]*\}/).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`),
    );
    expect(titles.some((t) => t.test(q.test)), `${q.spec} has no test "${q.test}"`).toBe(true);
    expect(q.failure, q.test).toMatch(/tracked in #\d+/);
    expect(q.failure.length, q.test).toBeGreaterThan(40);
  }
  // Every step that runs Playwright on the stack leaves the quarantine out.
  const steps = readFileSync(WORKFLOW, "utf8").split(/\n(?=      - name: )/).filter((b) => /npx playwright test/.test(b));
  expect(steps.length).toBeGreaterThan(4);
  for (const step of steps) expect(step, step.split("\n")[0]).toContain('E2E_QUARANTINE: "1"');
});

test("the quarantine pattern leaves out exactly the listed title, not one it is the start of or a sibling", () => {
  const p = quarantinePattern([{ spec: "x.spec.ts", test: "a (b) at 1920px", failure: "" }])!;
  expect(p.test(" x.spec.ts suite a (b) at 1920px")).toBe(true);
  expect(p.test(" x.spec.ts suite a (b) at 320px")).toBe(false);
  expect(p.test(" x.spec.ts suite a (b) at 1920px, again")).toBe(false);
  expect(quarantinePattern([])).toBeUndefined();
});

test("e2e.yml asks scripts/ci-stack-specs.mjs for every list and names no spec by hand", () => {
  const workflow = readFileSync(WORKFLOW, "utf8");
  expect(handNamedSpecs(workflow)).toEqual([]);
  for (const l of CI_LISTS) {
    expect(workflow, l).toMatch(new RegExp(`scripts/ci-stack-specs\\.mjs ${l}(?![\\w-])`));
  }
  // Every job fails the run: a tier that only reported hid 15 to 21 failing tests for eight days.
  expect(runLines(workflow).filter((l) => /continue-on-error/.test(l))).toEqual([]);
});

test("the runners of a job share its list out: every spec on exactly one, about as long each", () => {
  const workflow = readFileSync(WORKFLOW, "utf8");
  const parts = 3;
  expect(workflow).toContain(`part: [${Array.from({ length: parts }, (_, i) => i + 1).join(", ")}]`);
  const times = JSON.parse(readFileSync(join(E2E, "ci-spec-seconds.json"), "utf8")) as Record<"chromium" | "webkit", Record<string, number>>;
  for (const l of ["chromium", "webkit", "extended"] as const) {
    expect(workflow, l).toContain(`scripts/ci-stack-specs.mjs ${l} \${{ matrix.part }}/${parts})`);
    const seconds = l === "webkit" ? times.webkit : times.chromium;
    const shares = Array.from({ length: parts }, (_, i) => ciPart(l, specs, times, i + 1, parts));
    expect(shares.flat().sort(), l).toEqual(ciList(l, specs));
    const took = shares.map((names, i) => names.reduce((sum, n) => sum + (seconds[n] ?? 0), i === 0 ? aheadOf(l, specs, seconds) : 0));
    expect(Math.max(...took) - Math.min(...took), `${l}: ${took.join(", ")} s`).toBeLessThan(120);
  }
});

test("the first runner gets less of the list for what only it runs besides", () => {
  const names = Array.from({ length: 30 }, (_, i) => `s${i}.spec.ts`);
  const seconds = Object.fromEntries(names.map((n) => [n, 10]));
  const lengths = (ahead: number) => [1, 2, 3].map((part) => shardOf(names, seconds, part, 3, ahead).length);
  expect(lengths(0)).toEqual([10, 10, 10]);
  expect(lengths(60)).toEqual([6, 12, 12]);

  // The migration specs in both jobs, and the phone-only ones in the extended one: the workflow's `matrix.part == 1`.
  const workflow = readFileSync(WORKFLOW, "utf8");
  expect(workflow).toContain("if: matrix.engine == 'chromium' && matrix.part == 1");
  expect(workflow).toContain('if [ "${{ matrix.part }}" = 1 ] && mobile=');
  const times = { "a-migration.spec.ts": 20, "phone.spec.ts": 30 };
  const file = (name: string, browser: boolean, source: string): SpecFile => ({ name, browser, source, stack: true });
  const some = [file("a-migration.spec.ts", false, "HAS_STACK"), file("phone.spec.ts", true, ["project", 'name !== "mobile"'].join("."))];
  expect(aheadOf("extended", some, times)).toBe(2 * (5 + 20 + 5 + 30));
  expect(aheadOf("webkit", some, times)).toBe(0);
});

test("a spec that only writes a stack's address into a stand-in is not one that reads the stack", () => {
  expect(specs.find((s) => s.name === "self-update-container-mode.spec.ts")?.stack).toBe(false);
  expect(specs.find((s) => s.name === "event-search-live.spec.ts")?.stack).toBe(true);
});

test("the hand-named check finds a spec on a run line and ignores one in a comment", () => {
  expect(handNamedSpecs("        run: npx playwright test e2e/smoke.spec.ts e2e/a-b.spec.ts --project=desktop")).toEqual([
    "e2e/smoke.spec.ts",
    "e2e/a-b.spec.ts",
  ]);
  expect(handNamedSpecs("      # the suite itself shipped in v1.0.9 (webapp/e2e/smoke.spec.ts)")).toEqual([]);
});
