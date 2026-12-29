#!/usr/bin/env node
/*
  Write e2e/ci-spec-seconds.json: how long each spec file takes in the stack
  jobs, which is what e2e/ci-stack.ts shares them out by.

    node scripts/ci-spec-seconds.mjs <run id> [<run id> ...]

  The ids are green runs of .github/workflows/e2e.yml (`gh run list
  --workflow e2e.yml`); with several, each file gets its middle value. Needs
  `gh`, signed in. Worth doing when one half of a job takes minutes longer
  than the other; nothing breaks while the file is out of date.
*/
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Files quicker than this are left out: they move nothing. */
const FLOOR = 3;
const LINE = /[✓✘] +\d+ \[(\w+)\] › (?:e2e\/)?([\w.-]+\.spec\.ts):.*\((\d+(?:\.\d+)?)(ms|s|m)\)\s*$/;
const UNIT = { ms: 0.001, s: 1, m: 60 };

const runs = process.argv.slice(2);
if (runs.length === 0 || runs.some((r) => !/^\d+$/.test(r))) {
  console.error("usage: ci-spec-seconds.mjs <run id> [<run id> ...]");
  process.exit(2);
}

const found = { chromium: new Map(), webkit: new Map() };
for (const run of runs) {
  const log = execFileSync("gh", ["run", "view", run, "--log"], { encoding: "utf8", maxBuffer: 1 << 30 });
  const sums = { chromium: new Map(), webkit: new Map() };
  for (const line of log.split("\n")) {
    const m = LINE.exec(line.replace(/\x1b\[[0-9;]*m/g, ""));
    if (!m || line.startsWith("Stack specs on a dev server")) continue;
    const engine = sums[m[1] === "webkit" ? "webkit" : "chromium"];
    engine.set(m[2], (engine.get(m[2]) ?? 0) + Number(m[3]) * UNIT[m[4]]);
  }
  for (const engine of Object.keys(sums)) {
    for (const [file, s] of sums[engine]) found[engine].set(file, [...(found[engine].get(file) ?? []), s]);
  }
}

const table = Object.fromEntries(
  Object.entries(found).map(([engine, files]) => [
    engine,
    Object.fromEntries(
      [...files]
        .map(([file, all]) => [file, Math.round(all.sort((a, b) => a - b)[Math.floor(all.length / 2)])])
        .filter(([, s]) => s >= FLOOR)
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    ),
  ]),
);
writeFileSync(fileURLToPath(new URL("../e2e/ci-spec-seconds.json", import.meta.url)), `${JSON.stringify(table, null, 2)}\n`);
console.log(Object.entries(table).map(([engine, files]) => `${engine}: ${Object.keys(files).length} files`).join(", "));
