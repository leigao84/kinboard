import { test, expect } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * migrate.sh puts a file into one transaction unless the file opens its own or
 * is marked `-- no-transaction:`. The check in CI
 * (scripts/ci/check-additive-migrations.mjs) keeps new files from doing the
 * first and wants a reason for the second. Both have to read a file the same
 * way: here each gets the same files, and the runner shows what it decided by
 * what it sends to a stand-in for psql.
 */

interface Lint {
  opensTransaction(sql: string): boolean;
  findTransactionBreaks(sql: string): { line: number; excerpt: string }[];
}
const lintModule = import("../../scripts/ci/check-additive-migrations.mjs") as unknown as Promise<Lint>;
const RUNNER = join(__dirname, "..", "docker", "migrate.sh");
const MIGRATIONS = join(__dirname, "..", "docker", "migrations");

/** The names of the files migrate.sh applies without a transaction around them. */
function unwrapped(files: Record<string, string>): string[] {
  const root = mkdtempSync(join(tmpdir(), "migrate-reading-"));
  try {
    writeFileSync(join(root, "psql"), `#!/bin/sh\nn=$(($(cat "${root}/n" 2>/dev/null || echo 0) + 1)); echo $n > "${root}/n"; cat > "${root}/sent-$n"\n`, { mode: 0o755 });
    for (const [name, sql] of Object.entries(files)) writeFileSync(join(root, name), sql);
    const r = spawnSync("sh", [RUNNER], { encoding: "utf8", env: { PATH: process.env.PATH, MIGRATIONS_DIR: root, PSQL: join(root, "psql") } as unknown as NodeJS.ProcessEnv });
    expect(r.status, r.stderr).toBe(0);
    const out: string[] = [];
    for (const f of readdirSync(root).filter((x) => x.startsWith("sent-"))) {
      const sent = readFileSync(join(root, f), "utf8");
      const name = sent.match(/WHERE name = '([^']+)'/)?.[1];
      // The runner's own BEGIN comes right after its lock timeout.
      if (name && !/SET lock_timeout = '30s';\nBEGIN;\n/.test(sent)) out.push(name);
    }
    return out.sort();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Files that open a transaction themselves, and look-alikes that don't. */
const OPENS: [string, string][] = [
  ["plain", "BEGIN;\nSELECT 1;\nCOMMIT;\n"],
  ["lowercase, indented", "  begin ;\nSELECT 1;\ncommit;\n"],
  ["with a mode", "BEGIN ISOLATION LEVEL SERIALIZABLE;\nSELECT 1;\nCOMMIT;\n"],
  ["work, read only", "BEGIN WORK READ ONLY;\nSELECT 1;\nCOMMIT;\n"],
  ["over two lines", "START\n  TRANSACTION;\nSELECT 1;\nCOMMIT;\n"],
  ["behind a statement on its line", "SELECT 1; BEGIN; SELECT 2; COMMIT;\n"],
  ["behind a comment", "/* why */ BEGIN; -- now\nSELECT 1;\nCOMMIT;\n"],
  ["after a body with a quote in it", "DO $$ BEGIN PERFORM 'it''s'; END $$;\nBEGIN;\nCOMMIT;\n"],
];
const WRAPPED: [string, string][] = [
  ["in a line comment", "--\n   -- BEGIN;\nSELECT 1;\n"],
  ["in a block comment, indented", "/* as it was:\n   BEGIN;\n   /* nested */\n   COMMIT;\n*/\nSELECT 1;\n"],
  ["in a string", "SELECT 'one;\nBEGIN;\n';\n"],
  ["in an escape string", "SELECT E'it\\'s;\nBEGIN;\n';\n"],
  ["in a quoted name", "SELECT 1 AS \"a;\nBEGIN;\n\";\n"],
  ["in a function's body", "CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $fn$\nBEGIN\n  NULL;\n  BEGIN;\nEND $fn$;\n"],
  ["in a body kept in a body", "DO $a$ DECLARE s text := $b$\nBEGIN;\n$b$; BEGIN END $a$;\n"],
  ["a name that starts with it", "SELECT begin_at FROM t;\nSELECT a$b$ FROM t;\n"],
  ["the mark in capitals", "-- No-Transaction: not how it is written\nSELECT 1;\n"],
  ["the mark indented", "  -- no-transaction: not at the start of its line\nSELECT 1;\n"],
];

test("the runner and the check agree on which file opens a transaction of its own", async () => {
  const lint = await lintModule;
  const files = Object.fromEntries([...OPENS, ...WRAPPED].map(([, sql], i) => [`${String(i + 1).padStart(3, "0")}_x.sql`, sql]));
  const names = Object.keys(files);
  expect(names.filter((n) => lint.opensTransaction(files[n])), "the check").toEqual(names.slice(0, OPENS.length));
  expect(unwrapped(files), "the runner").toEqual(names.slice(0, OPENS.length));
});

test("the mark, as the check looks for it, keeps the runner's transaction away", () => {
  expect(unwrapped({ "001_a.sql": "-- no-transaction: an index built beside running writes\nCREATE INDEX CONCURRENTLY a ON t (id);\n" })).toEqual(["001_a.sql"]);
});

test("every migration there is: read alike, and those that always opened their own still do", async () => {
  const lint = await lintModule;
  const files = Object.fromEntries(readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).map((f) => [f, readFileSync(join(MIGRATIONS, f), "utf8")]));
  const own = Object.keys(files).filter((f) => lint.opensTransaction(files[f])).sort();
  expect(own.map((f) => f.slice(0, 3))).toEqual(["034", "049", "059", "064", "104", "106", "107", "115", "116", "126", "132", "143"]);
  expect(unwrapped(files)).toEqual(own);
});

test("the check finds every way a file ends or opens the runner's transaction", async () => {
  const { findTransactionBreaks } = await lintModule;
  for (const sql of [
    "SELECT 1;\nEND;\n", "END", "COMMIT AND CHAIN;", "commit and no chain;", "ROLLBACK AND CHAIN;", "END AND CHAIN;",
    "BEGIN ISOLATION LEVEL SERIALIZABLE;", "BEGIN READ WRITE;", "ABORT;", "PREPARE TRANSACTION 'x';",
    "DO $$ BEGIN PERFORM 1; COMMIT AND CHAIN; END $$;", ...OPENS.map(([, s]) => s),
  ]) {
    expect(findTransactionBreaks(sql), sql).not.toEqual([]);
  }
  for (const sql of [
    "SAVEPOINT a;\nROLLBACK TO a;\nROLLBACK TO SAVEPOINT a;\n",
    "DO $$ BEGIN IF true THEN BEGIN PERFORM 1; END; END IF; END; $$;\n",
    "SELECT CASE WHEN true THEN 1 END;\n",
    "CREATE FUNCTION f() RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT 1; SELECT 2; END;\nSELECT 1;\n",
    ...WRAPPED.map(([, s]) => s),
  ]) {
    expect(findTransactionBreaks(sql), sql).toEqual([]);
  }
  expect(findTransactionBreaks("SELECT 1;\n-- halfway\nEND;\n")).toEqual([{ line: 3, excerpt: "END" }]);
});
