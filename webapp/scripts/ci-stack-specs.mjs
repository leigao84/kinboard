#!/usr/bin/env node
/*
  Print the spec files one stack job in .github/workflows/e2e.yml runs, as
  `e2e/<name>` paths separated by spaces, for `npx playwright test $(...)`.

    node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-stack-specs.mjs <list> [<part>/<parts>] [--count]

  <list> is one of e2e/ci-stack.ts's CI_LISTS: serial, chromium, webkit,
  extended-serial, extended, extended-mobile, first-run and dev-server.

  With <part>/<parts>, e.g. 2/3, only that runner's share of the list, by how
  long each file took before (e2e/ci-spec-seconds.json).

  The rules are in e2e/ci-stack.ts; which specs need a browser comes from
  e2e/spec-projects.ts, the same split playwright.config.ts uses. Both are
  TypeScript, loaded with Node's own type stripping (Node 22.18 or later).
  Run from webapp/.

  It exits non-zero rather than print an empty list: `playwright test` with
  no files runs every spec, which is not what an empty job means.
*/
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const e2e = resolve(here, "..", "e2e");
const { splitSpecs } = await import(join(e2e, "spec-projects.ts"));
const { CI_LISTS, ciList, readsTheStack, shardOf } = await import(join(e2e, "ci-stack.ts"));

const [job, ...rest] = process.argv.slice(2);
const count = rest.includes("--count");
const share = rest.find((a) => a !== "--count");
const [, part, parts] = (/^([1-9]\d*)\/([1-9]\d*)$/.exec(share ?? "1/1") ?? []).map(Number);
if (!CI_LISTS.includes(job) || !part || part > parts) {
  console.error(`usage: ci-stack-specs.mjs <${CI_LISTS.join("|")}> [<part>/<parts>] [--count]`);
  process.exit(2);
}

const split = splitSpecs(e2e);
const spec = (file, browser) => ({ name: basename(file), browser, source: readFileSync(file, "utf8"), stack: readsTheStack(file, e2e) });
const specs = [...split.unit.map((f) => spec(f, false)), ...[...split.browser.keys()].map((f) => spec(f, true))];
const seconds = JSON.parse(readFileSync(join(e2e, "ci-spec-seconds.json"), "utf8"));
const names = shardOf(ciList(job, specs), job === "webkit" ? seconds.webkit : seconds.chromium, part, parts);
if (names.length === 0) {
  console.error(`ci-stack-specs: no specs for ${job}`);
  process.exit(1);
}
console.log(count ? String(names.length) : names.map((n) => `e2e/${n}`).join(" "));
