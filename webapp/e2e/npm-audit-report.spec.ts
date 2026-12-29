import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** scripts/ci/npm-audit-report.mjs with an `npm` of the test's own: what the weekly run writes, and that it never fails. */
const SCRIPT = join(__dirname, "..", "..", "scripts", "ci", "npm-audit-report.mjs");

let dir: string;
test.beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "e2e-npm-audit-"))));
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Runs the script; `npm audit` prints `all`, or `shipped` with --omit=dev, and ends as npm does when it finds something. */
function run(all: string, shipped = all): string {
  writeFileSync(join(dir, "all"), all);
  writeFileSync(join(dir, "shipped"), shipped);
  writeFileSync(join(dir, "npm"), `#!/bin/sh\ncase "$*" in *--omit=dev*) cat "${dir}/shipped" ;; *) cat "${dir}/all" ;; esac\nexit 1\n`);
  chmodSync(join(dir, "npm"), 0o755);
  const summary = join(dir, "summary.md");
  writeFileSync(summary, "");
  execFileSync(process.execPath, [SCRIPT, dir], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_STEP_SUMMARY: summary } });
  return readFileSync(summary, "utf8");
}

const advisory = (name: string, severity: string, fixAvailable: unknown) => ({
  name, severity, fixAvailable, via: [{ name, severity, title: `A | bad ${name}`, url: `https://example.invalid/${name}`, range: "<2" }],
});
const found = (...list: { name: string }[]) =>
  JSON.stringify({ vulnerabilities: Object.fromEntries(list.map((v) => [v.name, v])), metadata: { vulnerabilities: { total: list.length } } });

test("the worst first, what the app runs with told apart, and a package named once", () => {
  const low = advisory("tool", "low", { name: "tool", version: "3.0.0" });
  const high = advisory("lib", "high", true);
  const parent = { name: "parent", severity: "high", fixAvailable: true, via: ["lib"] };
  const text = run(found(low, high, parent), found(high, parent));
  expect(text).toContain("npm audit: 2 known, 1 of them in packages the app runs with");
  expect(text.split("\n").filter((l) => /^\| (high|low)/.test(l))).toEqual([
    "| high | lib <2 | app | yes | [A \\| bad lib](https://example.invalid/lib) |",
    "| low | tool <2 | development | with tool 3.0.0 | [A \\| bad tool](https://example.invalid/tool) |",
  ]);
});

test("nothing known, and a registry that does not answer, are both said and neither fails", () => {
  expect(run(found())).toContain("no known advisories");
  expect(run('{"message":"request to the registry failed"}')).toContain("No result: request to the registry failed");
  expect(run("")).toContain("No result");
});
