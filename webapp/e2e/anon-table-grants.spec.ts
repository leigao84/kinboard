import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { codeOnly } from "./source-helpers";
import { SKIP_WITHOUT_DATABASE, dbContainer } from "./whole-database";

/**
 * A request without a family token has no privilege on any table
 * (migrations/138_no_table_grants_without_sign_in.sql): not on the tables
 * there are, and not on one a later migration creates without a policy.
 */

const MIGRATIONS = join(process.cwd(), "docker", "migrations");
const SELF = "138_no_table_grants_without_sign_in.sql";

/** GRANTs that name `anon` and are not on a function. */
const anonTableGrants = (sql: string) =>
  [...codeOnly(sql, { sql: true }).matchAll(/\bGRANT\b[^;]*?\bTO\b[^;]*?\banon\b[^;]*;/gi)]
    .map((m) => m[0]).filter((g) => !/\bON\s+(FUNCTION|SCHEMA)\b/i.test(g));

test("no later migration grants a table to anon", () => {
  const files = readdirSync(MIGRATIONS).filter((f) => /^\d{3}_.*\.sql$/.test(f));
  // Guard the guard: earlier ones do, and are found.
  expect(anonTableGrants(readFileSync(join(MIGRATIONS, "050_attention.sql"), "utf8"))).toHaveLength(2);
  expect(files).toContain(SELF);
  for (const f of files.filter((name) => name > SELF)) {
    expect(anonTableGrants(readFileSync(join(MIGRATIONS, f), "utf8")), `${f}: grant it to authenticated only`).toEqual([]);
  }
});

test.describe("live database", () => {
  test.skip(SKIP_WITHOUT_DATABASE, "no database container reachable, and no FAMILY_CODE promising a stack");

  function psql(sql: string): string {
    return execFileSync(
      "docker",
      ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
      { input: `BEGIN;\n${sql}\nROLLBACK;\n`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    ).trim();
  }
  const PRIVILEGES = `unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p`;

  test("anon holds no privilege on any table or view, nor on a column of one", () => {
    expect(psql(`
      SELECT c.relname || ':' || p
        FROM pg_class c, ${PRIVILEGES}
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p','v','m','f')
         AND pg_has_role(c.relowner, 'USAGE') AND has_table_privilege('anon', c.oid, p);
      SELECT table_name || '.' || column_name || ':' || privilege_type
        FROM information_schema.column_privileges WHERE table_schema = 'public' AND grantee = 'anon';`)).toBe("");
    // Non-vacuity: the same question about the family token's role finds its tables.
    expect(Number(psql(`
      SELECT count(*) FROM pg_class c
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND has_table_privilege('authenticated', c.oid, 'SELECT');`)))
      .toBeGreaterThan(20);
  });

  test("a table made later starts closed to anon, and as before for the family token and the server", () => {
    expect(psql(`
      CREATE TABLE public.claude_new_table (id bigserial PRIMARY KEY);
      SELECT string_agg(r, ',' ORDER BY r) FROM unnest(ARRAY['anon','authenticated','service_role']) r
       WHERE has_table_privilege(r, 'public.claude_new_table', 'SELECT,INSERT,UPDATE,DELETE');
      SELECT string_agg(r, ',' ORDER BY r) FROM unnest(ARRAY['anon','authenticated','service_role']) r
       WHERE has_sequence_privilege(r, 'public.claude_new_table_id_seq', 'USAGE,SELECT,UPDATE');`).split("\n"))
      .toEqual(["authenticated,service_role", "authenticated,service_role"]);
  });
});
