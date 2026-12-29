import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SKIP_WITHOUT_DATABASE, dbContainer } from "./whole-database";

/**
 * Migrations 161 (when Home Assistant last answered) and 162 (since when a
 * token has been in steady use) against the running database, inside
 * BEGIN ... ROLLBACK, each applied twice.
 */

test.skip(SKIP_WITHOUT_DATABASE, "no database container reachable, and no FAMILY_CODE promising a stack");

const migration = (file: string) => readFileSync(join(__dirname, "..", "docker", "migrations", file), "utf8");
const CONTACT = migration("161_home_assistant_contact.sql");
const STEADY = migration("162_integration_tokens_steady_since.sql");
const FAMILY = "0f0f0f0f-0000-4000-8000-0000000b1d61";

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    { input: `BEGIN;\n${sql}\nROLLBACK;\n`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
  ).trim();
}
const newFamily = `INSERT INTO families (id, name, join_code) VALUES ('${FAMILY}', 'claude-ha-contact', 'CLHA' || upper(substr(md5(random()::text), 1, 6)));`;

test("161: one time per family, server only, kept by a second run, gone with the family", () => {
  const out = psql(`
    DROP TABLE IF EXISTS public.home_assistant_contact;
    ${CONTACT}
    ${newFamily}
    INSERT INTO home_assistant_contact VALUES ('${FAMILY}', '2026-12-01T10:00:00Z');
    ${CONTACT}
    SELECT 'kept:' || (reached_at = '2026-12-01T10:00:00Z') FROM home_assistant_contact WHERE family_id = '${FAMILY}';
    SELECT 'roles:' || string_agg(r || '=' || has_table_privilege(r, 'public.home_assistant_contact', p), ',' ORDER BY r, p)
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r, unnest(ARRAY['SELECT', 'UPDATE']) p;
    DELETE FROM families WHERE id = '${FAMILY}';
    SELECT 'left:' || count(*) FROM home_assistant_contact WHERE family_id = '${FAMILY}';`);
  expect(out).toContain("kept:true");
  expect(out).toContain("roles:anon=false,anon=false,authenticated=false,authenticated=false,service_role=true,service_role=true");
  expect(out).toContain("left:0");
});

test("162: nothing is claimed about a token from before, and a second run keeps what is known", () => {
  const out = psql(`
    ALTER TABLE public.integration_tokens DROP COLUMN IF EXISTS steady_since;
    ${newFamily}
    INSERT INTO integration_tokens (family_id, name, token_hash, last_used_at) VALUES ('${FAMILY}', 'claude-old', md5(random()::text), now() - interval '21 days');
    ${STEADY}
    SELECT 'old:' || (steady_since IS NULL) FROM integration_tokens WHERE family_id = '${FAMILY}';
    UPDATE integration_tokens SET steady_since = '2026-12-01T00:00:00Z' WHERE family_id = '${FAMILY}';
    ${STEADY}
    SELECT 'kept:' || (steady_since = '2026-12-01T00:00:00Z') FROM integration_tokens WHERE family_id = '${FAMILY}';
    SELECT 'browser:' || has_column_privilege('authenticated', 'public.integration_tokens', 'steady_since', 'SELECT');`);
  expect(out).toContain("old:true");
  expect(out).toContain("kept:true");
  expect(out).toContain("browser:false");
});
