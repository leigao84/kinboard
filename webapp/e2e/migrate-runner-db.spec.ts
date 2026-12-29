import { test, expect } from "@playwright/test";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * migrate.sh against a real database: a file applies in one piece or not at
 * all, two runs at once take turns, and a table somebody else holds makes a
 * run fail instead of hang.
 *
 * A throwaway postgres:15-alpine container (no ports, removed afterwards), one
 * database per test. Skipped where there is no Docker.
 */

const RUNNER = join(__dirname, "..", "docker", "migrate.sh");
const NAME = `kb-migrate-runner-spec-${process.pid}`;
const hasDocker = spawnSync("docker", ["info"], { stdio: "ignore" }).status === 0;

function psql(db: string, sql: string): string {
  return execFileSync("docker", ["exec", "-i", NAME, "psql", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1", "-qtA"], {
    input: sql, encoding: "utf8",
  }).trim();
}

let n = 0;
function database(): string {
  const db = `t${++n}`;
  psql("postgres", `CREATE DATABASE ${db};`);
  return db;
}

const dirs: string[] = [];
function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "migrate-runner-"));
  dirs.push(dir);
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(dir, name), sql);
  return dir;
}

/** One run of migrate.sh, started now and awaited by the caller. */
function migrate(db: string, dir: string, env: Record<string, string> = {}): Promise<{ status: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawn("sh", [RUNNER], {
      env: { PATH: process.env.PATH, MIGRATIONS_DIR: dir, PSQL: `docker exec -i ${NAME} psql -U postgres -d ${db}`, ...env } as unknown as NodeJS.ProcessEnv,
    });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    child.on("close", (status) => resolve({ status, out }));
  });
}

const recorded = (db: string) => psql(db, "SELECT string_agg(name, ' ' ORDER BY name) FROM tiedenwerk.schema_migrations;");
const tables = (db: string) => psql(db, "SELECT string_agg(tablename, ' ' ORDER BY tablename) FROM pg_tables WHERE schemaname = 'public';");

test.describe("migrate.sh: a file in one piece, one run at a time", () => {
  test.skip(!hasDocker, "no Docker here");
  test.describe.configure({ mode: "serial" });

  test.beforeAll(() => {
    execFileSync("docker", ["run", "-d", "--rm", "--name", NAME, "-e", "POSTGRES_PASSWORD=spec", "postgres:15-alpine"], { stdio: "ignore" });
    // Over TCP: the image's own first server answers on the socket only.
    for (let i = 0; i < 120; i++) {
      if (spawnSync("docker", ["exec", NAME, "psql", "-h", "127.0.0.1", "-U", "postgres", "-c", "SELECT 1"], { stdio: "ignore" }).status === 0) return;
      execFileSync("sleep", ["0.5"]);
    }
    throw new Error("postgres did not start");
  });
  test.afterAll(() => {
    spawnSync("docker", ["rm", "-f", NAME], { stdio: "ignore" });
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  test("a file that fails halfway leaves nothing behind, and applies whole once it can", async () => {
    const db = database();
    const dir = folder({
      "001_first.sql": "CREATE TABLE first (id int);\n",
      "002_half.sql": "CREATE TABLE half (id int);\nINSERT INTO needed VALUES (1);\n",
    });
    const failed = await migrate(db, dir);
    expect(failed.status).toBe(1);
    expect(failed.out).toContain("FAILED: 002_half.sql");
    expect(tables(db)).toBe("first");
    expect(recorded(db)).toBe("001_first.sql");

    psql(db, "CREATE TABLE needed (id int);");
    const again = await migrate(db, dir);
    expect(again.status, again.out).toBe(0);
    expect(tables(db)).toBe("first half needed");
    expect(again.out).toContain("done: 1 applied, 1 already up to date");
  });

  test("a last statement without a semicolon, or with a comment behind it, still counts", async () => {
    const db = database();
    const run = await migrate(db, folder({ "001_a.sql": "CREATE TABLE a (id int)", "002_b.sql": "CREATE TABLE b (id int); -- the end" }));
    expect(run.status, run.out).toBe(0);
    expect(tables(db)).toBe("a b");
    expect(recorded(db)).toBe("001_a.sql 002_b.sql");
  });

  test("a file with a transaction of its own, or marked as unable to run in one, runs as it is", async () => {
    const db = database();
    const run = await migrate(db, folder({
      "001_own.sql": "BEGIN;\nCREATE TABLE own (id int);\nCOMMIT;\n",
      "002_index.sql": "-- no-transaction: a CONCURRENTLY build cannot run inside one\nCREATE INDEX CONCURRENTLY own_id ON own (id);\n",
    }));
    expect(run.status, run.out).toBe(0);
    expect(run.out).not.toContain("WARNING");
    expect(psql(db, "SELECT indisvalid FROM pg_index WHERE indexrelid = 'own_id'::regclass;")).toBe("t");
    expect(recorded(db)).toBe("001_own.sql 002_index.sql");
  });

  test("two runs at once: each file is applied once and both succeed", async () => {
    const db = database();
    // Neither file could be applied twice: a second CREATE TABLE fails.
    const dir = folder({
      "001_slow.sql": "SELECT pg_sleep(2);\nCREATE TABLE slow (id int);\n",
      "002_own.sql": "BEGIN;\nSELECT pg_sleep(1);\nCREATE TABLE own (id int);\nCOMMIT;\n",
    });
    // The bookkeeping exists, so both runs get as far as the files.
    expect((await migrate(db, folder({ "000_none.sql": "SELECT 1;\n" }))).status).toBe(0);
    const runs = await Promise.all([migrate(db, dir), migrate(db, dir)]);
    for (const run of runs) expect(run.status, run.out).toBe(0);
    expect(tables(db)).toBe("own slow");
    expect(runs.map((r) => r.out).join("")).toContain("001_slow.sql was applied by another run just now");
  });

  test("a table held by somebody else fails the run instead of hanging it", async () => {
    const db = database();
    psql(db, "CREATE TABLE busy (id int);");
    const holder = spawn("docker", ["exec", "-i", NAME, "psql", "-U", "postgres", "-d", db, "-q"], { stdio: ["pipe", "ignore", "ignore"] });
    holder.stdin.write("BEGIN; LOCK TABLE busy IN ACCESS SHARE MODE;\n");
    await expect.poll(() => psql(db, "SELECT count(*) FROM pg_locks WHERE relation = 'busy'::regclass;")).toBe("1");
    const dir = folder({ "001_busy.sql": "CREATE TABLE before_it (id int);\nALTER TABLE busy ADD COLUMN extra int;\n" });
    // A run that would wait for good is ended by the holder letting go, far past the timeout.
    const letGo = setTimeout(() => holder.stdin.end(), 15_000);
    const run = await migrate(db, dir, { MIGRATE_LOCK_TIMEOUT: "1s" });
    clearTimeout(letGo);
    expect(run.status).toBe(1);
    expect(run.out).toContain("lock timeout");
    expect(tables(db)).toBe("busy");
    holder.stdin.end();
    await new Promise((resolve) => holder.on("close", resolve));
    const again = await migrate(db, dir, { MIGRATE_LOCK_TIMEOUT: "1s" });
    expect(again.status, again.out).toBe(0);
  });
});
