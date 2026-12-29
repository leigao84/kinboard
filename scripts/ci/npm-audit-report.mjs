// The known advisories against the webapp's npm packages, as a table in the
// job summary and one notice on the run. A report only: it ends with 0
// whatever it finds, and also when the registry does not answer.
//
//   node scripts/ci/npm-audit-report.mjs [<folder with package-lock.json>]
//
// Tested by webapp/e2e/npm-audit-report.spec.ts.

import { spawnSync } from "node:child_process";
import { appendFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const LEVELS = ["critical", "high", "moderate", "low", "info"];
const cell = (text) => String(text).replace(/[\\|]/g, "\\$&").replace(/\s+/g, " ");

/** `npm audit --json` in words: { notice, markdown }. `shipped` is the same without the development packages. */
export function report(all, shipped) {
  if (!all?.metadata?.vulnerabilities || !shipped?.metadata?.vulnerabilities) {
    const why = cell(all?.message ?? all?.error?.summary ?? "no answer");
    return { notice: `npm audit gave no result: ${why}`, markdown: `## npm audit\n\nNo result: ${why}\n` };
  }
  const inApp = new Set(Object.keys(shipped.vulnerabilities));
  const rows = Object.values(all.vulnerabilities)
    // A package that only depends on an affected one is named by that one's row.
    .flatMap((v) => v.via.filter((via) => typeof via === "object").map((via) => ({ ...via, fix: v.fixAvailable })))
    .sort((a, b) => LEVELS.indexOf(a.severity) - LEVELS.indexOf(b.severity) || (a.name < b.name ? -1 : 1));
  const running = rows.filter((r) => inApp.has(r.name)).length;
  const notice = rows.length === 0 ? "npm audit: no known advisories" : `npm audit: ${rows.length} known, ${running} of them in packages the app runs with`;
  const table = rows.map((r) => {
    const fix = r.fix === true ? "yes" : r.fix ? `with ${r.fix.name} ${r.fix.version}` : "no";
    return `| ${r.severity} | ${cell(r.name)} ${cell(r.range)} | ${inApp.has(r.name) ? "app" : "development"} | ${fix} | [${cell(r.title)}](${r.url}) |`;
  });
  return {
    notice,
    markdown: [`## npm audit`, "", notice, ...(rows.length ? ["", "| Severity | Package | Used in | Fix | Advisory |", "|---|---|---|---|---|", ...table] : []), ""].join("\n"),
  };
}

function audit(cwd, ...args) {
  const run = spawnSync("npm", ["audit", "--json", ...args], { cwd, encoding: "utf8", maxBuffer: 1 << 28, timeout: 120_000 });
  try {
    return JSON.parse(run.stdout);
  } catch {
    return { message: run.error?.message ?? run.stderr?.trim().split("\n")[0] };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const cwd = process.argv[2] ?? "webapp";
  const { notice, markdown } = report(audit(cwd), audit(cwd, "--omit=dev"));
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=npm audit::${notice}`);
}
