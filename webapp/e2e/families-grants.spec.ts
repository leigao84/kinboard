import { test, expect } from "@playwright/test";
import { execFileSync } from "child_process";
import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";
import { codeOnly } from "./source-helpers";
import { DB_CONTAINER, SKIP_WITHOUT_DATABASE, dbContainer } from "./whole-database";

/**
 * Only the server creates or deletes a family.
 *
 * Deleting a family cascades to everything it owns. The one intended way to do
 * it is DELETE /api/family, which needs a session and the family's name typed
 * back. The browser roles used to hold DELETE (and INSERT) on `families` under
 * a FOR ALL policy, so a family token could do the same thing through the
 * database API with no confirmation at all.
 *
 * The browser reads its own row and renames it; those must keep working, so
 * they are asserted too. Renaming is all it may change: the rest of the row is
 * written by the server, and migrations/136_families_update_columns.sql
 * narrows UPDATE to the columns a rename writes.
 */

const DOCKER = join(__dirname, "..", "docker");
const SRC = join(__dirname, "..", "src");

const rls = codeOnly(readFileSync(join(DOCKER, "migrations/049_row_level_security.sql"), "utf8"), { sql: true });
const revoke = codeOnly(readFileSync(join(DOCKER, "migrations/068_families_server_only.sql"), "utf8"), { sql: true });

const COLUMNS_SELF = "migrations/136_families_update_columns.sql";
const columns = codeOnly(readFileSync(join(DOCKER, COLUMNS_SELF), "utf8"), { sql: true });
/** What a browser may write on its family's row: what useRenameFamily sends. */
const BROWSER_COLUMNS = ["name", "updated_at"];

/** Every CREATE POLICY statement on public.families, as written. */
function familiesPolicies(sql: string): string[] {
  return [...sql.matchAll(/CREATE\s+POLICY\s+\w+\s+ON\s+(?:public\.)?families\b[^;]*;/gi)].map((m) => m[0]);
}

test.describe("migrations", () => {
  test("families policies cover only SELECT and UPDATE", () => {
    const policies = familiesPolicies(rls);
    // Guard the guard: a regex that stopped matching would pass vacuously.
    expect(policies.length).toBe(2);
    for (const p of policies) {
      expect(p, `families policy is not SELECT/UPDATE: ${p}`).toMatch(/\bFOR\s+(SELECT|UPDATE)\b/i);
      // Named *_family_scope, or the clean-up loop at the top of the file drops it every boot.
      expect(p).toMatch(/CREATE\s+POLICY\s+\w+_family_scope\b/i);
    }
  });

  test("the browser roles lose INSERT and DELETE on families", () => {
    const stmt = /REVOKE\s+([A-Z,\s]+?)\s+ON\s+(?:TABLE\s+)?public\.families\s+FROM\s+([a-z_,\s]+);/i.exec(revoke);
    expect(stmt, "no REVOKE on public.families").not.toBeNull();
    const privileges = stmt![1].toUpperCase();
    const roles = stmt![2];
    expect(privileges).toContain("DELETE");
    expect(privileges).toContain("INSERT");
    expect(roles).toMatch(/\banon\b/);
    expect(roles).toMatch(/\bauthenticated\b/);
  });

  test("the revoke sorts after every migration that touches families", () => {
    const self = "migrations/068_families_server_only.sql";
    const touching = readdirSync(join(DOCKER, "migrations")).map((f) => `migrations/${f}`)
      // 136 comes later on purpose and only takes away: see the next test.
      .filter((f) => /^migrations\/\d{3}_.*\.sql$/.test(f) && f !== self && f !== COLUMNS_SELF)
      .filter((f) => touchesFamilies(codeOnly(readFileSync(join(DOCKER, f), "utf8"), { sql: true })))
      .sort();
    expect(touching).toContain("migrations/049_row_level_security.sql");
    for (const f of touching) expect(f < self, `${f} sorts after ${self}`).toBe(true);
  });

  test("136 gives the browser back only the rename's columns", () => {
    // Its one grant: nothing on the whole table, no INSERT, no DELETE.
    expect([...columns.matchAll(/\bGRANT\b[^;]*;/gi)].map((m) => m[0]))
      .toEqual([`GRANT UPDATE (${BROWSER_COLUMNS.join(", ")}) ON TABLE public.families TO authenticated;`]);
  });

  test("the browser's one update of a family writes only those columns", () => {
    const hooks = codeOnly(readFileSync(join(SRC, "hooks", "use-queries.ts"), "utf8"));
    const updates = [...hooks.matchAll(/\.from\("families"\)\s*\.update\(\{([^}]*)\}/g)];
    // Guard the guard: the rename is still there to be read.
    expect(updates.length).toBeGreaterThan(0);
    for (const u of updates) {
      const keys = u[1].split(",").map((part) => part.split(":")[0].trim()).filter(Boolean);
      for (const key of keys) expect(BROWSER_COLUMNS, `families.update writes ${key}`).toContain(key);
    }
  });

  test("what counts as touching families, and what is only a read", () => {
    for (const sql of [
      "GRANT INSERT, DELETE ON public.families TO authenticated;",
      "GRANT ALL ON TABLE families TO anon;",
      "CREATE POLICY families_all ON families FOR ALL USING (true);",
      "CREATE POLICY p ON public.families FOR SELECT USING (id IN (SELECT family_id FROM public.families));",
      "ALTER TABLE public.families OWNER TO postgres;",
      "DROP TABLE public.families; CREATE TABLE public.families (id uuid);",
      "DELETE FROM public.families WHERE true;",
    ]) expect(touchesFamilies(sql), sql).toBe(true);
    for (const sql of [
      "CREATE TABLE x (family_id uuid REFERENCES public.families(id));",
      "IF EXISTS (SELECT 1 FROM public.families) THEN",
      "INSERT INTO settings SELECT f.id FROM public.families f;",
      "RETURN jsonb_build_object('families', (SELECT count(*) FROM public.families));",
      "SELECT id::text FROM public.families ORDER BY 1",
      "REVOKE ALL ON FUNCTION public.f() FROM PUBLIC;",
    ]) expect(touchesFamilies(sql), sql).toBe(false);
  });
});

/**
 * Whether a migration does anything to `families` that could undo 068's
 * revoke: grant on it, put a policy on it, alter, recreate or write it.
 * A foreign key to it (`REFERENCES public.families(id)`) grants nothing, so
 * a later table that belongs to a family need not sort before the revoke;
 * nor does reading it in a query (`… FROM public.families`: 094_first_run
 * asks whether a family exists, 110_family_locale reads every family's id,
 * 122_stored_file_references counts them). A DELETE FROM is still a write.
 */
function touchesFamilies(sql: string): boolean {
  return /\bpublic\.families\b|\bON\s+families\b|\bTABLE\s+families\b/i.test(
    sql
      .replace(/\bREFERENCES\s+public\.families\s*\(\s*id\s*\)/gi, "")
      .replace(/(?<!\bDELETE\s+)\bFROM\s+public\.families\b/gi, ""),
  );
}

// Server-side helpers that delete a family with the service-role client they are
// handed. Each must be imported only from API routes; the test below checks it.
const SERVER_ONLY_FAMILY_DELETERS = [join(SRC, "lib", "family-create.ts")];

// A family is deleted through delete_family(), never a plain delete: only the
// function sets kinboard.hard_delete, without which the recycle bin's triggers
// leave the family's rows behind (#344). Granted to the service role alone.
const PLAIN_FAMILY_DELETE = /\.from\(\s*["']families["']\s*\)\s*\.delete\(/;
const DELETE_FAMILY_RPC = /\.rpc\(\s*["']delete_family["']/;

test("each allow-listed deleter deletes through delete_family", () => {
  for (const file of SERVER_ONLY_FAMILY_DELETERS) {
    const code = codeOnly(readFileSync(file, "utf8"));
    // Guard the guard: an entry that no longer deletes a family is stale.
    expect(code, `${file} no longer calls delete_family`).toMatch(DELETE_FAMILY_RPC);
    expect(code, `${file} deletes a family with a plain delete`).not.toMatch(PLAIN_FAMILY_DELETE);
  }
});

test("server-side family deleters are only imported from API routes", () => {
  const api = join(SRC, "app", "api");
  for (const file of SERVER_ONLY_FAMILY_DELETERS) {
    const mod = "@/" + file.slice(SRC.length + 1).replace(/\.tsx?$/, "");
    const importers: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && path !== file && readFileSync(path, "utf8").includes(`"${mod}"`)) importers.push(path);
      }
    };
    walk(SRC);
    expect(importers.length, `${mod} has no importers`).toBeGreaterThan(0);
    for (const path of importers) expect(path.startsWith(api + "/"), `${path} imports ${mod}`).toBe(true);
  }
});

test("no browser code deletes a family", () => {
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        // API routes run on the server with the service role.
        if (path === join(SRC, "app", "api")) continue;
        walk(path);
      } else if (/\.(ts|tsx)$/.test(name) && !SERVER_ONLY_FAMILY_DELETERS.includes(path)) {
        const code = codeOnly(readFileSync(path, "utf8"));
        if (PLAIN_FAMILY_DELETE.test(code) || DELETE_FAMILY_RPC.test(code)) offenders.push(path);
      }
    }
  };
  walk(SRC);
  expect(offenders).toEqual([]);
});

/*
  Against the running database: the grants and policies as they actually are
  after every migration has run, and a DELETE attempted as a family token.
  Everything happens inside BEGIN … ROLLBACK, so it leaves nothing behind.
*/
test.describe("live database", () => {
  test.skip(SKIP_WITHOUT_DATABASE, "no database container reachable, and no FAMILY_CODE promising a stack");

  function psql(sql: string): string {
    return execFileSync(
      "docker",
      ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
      { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    ).trim();
  }

  test("a family token holds SELECT on families and UPDATE on the rename's columns; no token holds nothing", () => {
    expect(DB_CONTAINER).not.toBeNull();
    const rows = psql(`
      SELECT r || ':' || p || ':' || has_table_privilege(r, 'public.families', p)
      FROM unnest(ARRAY['anon','authenticated']) r,
           unnest(ARRAY['SELECT','UPDATE','INSERT','DELETE']) p
      ORDER BY 1;`).split("\n");
    expect(rows).toEqual([
      "anon:DELETE:false",
      "anon:INSERT:false",
      "anon:SELECT:false",
      "anon:UPDATE:false",
      "authenticated:DELETE:false",
      "authenticated:INSERT:false",
      "authenticated:SELECT:true",
      "authenticated:UPDATE:false",
    ]);
    // UPDATE above is the whole row. Column by column:
    expect(psql(`
      SELECT r || ':' || string_agg(column_name, ',' ORDER BY column_name)
      FROM unnest(ARRAY['anon','authenticated']) r, information_schema.columns c
      WHERE c.table_schema = 'public' AND c.table_name = 'families'
        AND has_column_privilege(r, 'public.families', c.column_name, 'UPDATE')
      GROUP BY r ORDER BY 1;`)).toBe("authenticated:name,updated_at");
  });

  test("no families policy permits INSERT or DELETE", () => {
    const cmds = psql(`SELECT cmd FROM pg_policies WHERE schemaname = 'public' AND tablename = 'families' ORDER BY cmd;`);
    expect(cmds.split("\n")).toEqual(["SELECT", "UPDATE"]);
  });

  test("a family token can read and rename its family, and change or delete nothing else of it", () => {
    const own = "0f0f0f0f-0000-4000-8000-00000000c1a0";
    const other = "0f0f0f0f-0000-4000-8000-00000000c1a1";
    const out = psql(`
      BEGIN;
      INSERT INTO families (id, name, join_code) VALUES
        ('${own}', 'claude-grants-own', 'CLGR' || upper(substr(md5(random()::text), 1, 6))),
        ('${other}', 'claude-grants-other', 'CLGR' || upper(substr(md5(random()::text), 1, 6)));
      SET LOCAL ROLE authenticated;
      SELECT set_config('request.jwt.claims', '{"role":"authenticated","family_id":"${own}"}', true) IS NOT NULL;
      SELECT 'visible:' || string_agg(name, ',' ORDER BY name) FROM families;
      UPDATE families SET name = 'claude-grants-renamed', updated_at = now() WHERE id = '${own}';
      SELECT 'renamed:' || name FROM families WHERE id = '${own}';
      SELECT 'code-before:' || join_code FROM families WHERE id = '${own}';
      SAVEPOINT code;
      DO $$
      BEGIN
        UPDATE families SET join_code = 'AAAAAA', join_code_expires_at = NULL WHERE id = '${own}';
        PERFORM 1 / 0;
      EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'denied';
      END $$;
      ROLLBACK TO code;
      SAVEPOINT setup;
      DO $$
      BEGIN
        UPDATE families SET setup_completed = NOT setup_completed WHERE id = '${own}';
        PERFORM 1 / 0;
      EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'denied';
      END $$;
      ROLLBACK TO setup;
      SELECT 'code-after:' || join_code FROM families WHERE id = '${own}';
      SAVEPOINT attempt;
      DO $$
      BEGIN
        DELETE FROM families WHERE id = '${own}';
        RAISE NOTICE 'unreachable';
        PERFORM 1 / 0;
      EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'denied';
      END $$;
      ROLLBACK TO attempt;
      SELECT 'remaining:' || count(*) FROM families WHERE id = '${own}';
      ROLLBACK;`);
    expect(out).toContain("visible:claude-grants-own");
    expect(out).not.toContain("claude-grants-other");
    expect(out).toContain("renamed:claude-grants-renamed");
    // Anything but insufficient_privilege divides by zero and fails psql.
    const code = (label: string) => new RegExp(`${label}:(\\S+)`).exec(out)?.[1];
    expect(code("code-before")).toBeTruthy();
    expect(code("code-after")).toBe(code("code-before"));
    expect(out).toContain("remaining:1");
  });
});
