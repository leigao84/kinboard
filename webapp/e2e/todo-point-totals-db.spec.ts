import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SKIP_WITHOUT_DATABASE, dbContainer } from "./whole-database";

/**
 * Each child's points, added up by the database
 * (migrations/144_todo_point_totals.sql, #908): the same numbers as adding up
 * the awards, for the reader's own family and nobody else's, and read-only.
 * One transaction that is rolled back, so nothing is left behind.
 */

test.skip(SKIP_WITHOUT_DATABASE, "no database container reachable, and no FAMILY_CODE promising a stack");

const MIGRATION = readFileSync(join(process.cwd(), "docker", "migrations", "144_todo_point_totals.sql"), "utf8");
const id = (tail: string) => `c1a0de00-0144-4000-8000-0000000000${tail}`;
const FAMILY = id("f1");
const OTHER = id("f2");
const SEED = `
  INSERT INTO families (id, name, join_code) VALUES ('${FAMILY}', 'claude-totals', 'CLTOT1'), ('${OTHER}', 'claude-totals-2', 'CLTOT2');
  INSERT INTO people (id, family_id, name, color, is_child) VALUES
    ('${id("a1")}', '${FAMILY}', 'Mia', '#f00', true), ('${id("a2")}', '${FAMILY}', 'Ben', '#0f0', true), ('${id("b1")}', '${OTHER}', 'Eva', '#00f', true);
  INSERT INTO todo_point_awards (family_id, person_id, completion_key, points)
    SELECT '${FAMILY}', '${id("a1")}', 'claude-' || n, 2 FROM generate_series(1, 1500) n;
  INSERT INTO todo_point_awards (family_id, person_id, completion_key, points, kind, note) VALUES ('${FAMILY}', '${id("a1")}', 'claude-less', -100, 'adjustment', 'x');
  INSERT INTO todo_point_awards (family_id, person_id, completion_key, points) VALUES ('${OTHER}', '${id("b1")}', 'claude-1', 7);`;
const as = (role: string, family: string) => `
  DO $$ BEGIN PERFORM set_config('request.jwt.claims', '${JSON.stringify({ family_id: family })}', true); END $$;
  SET LOCAL ROLE ${role};`;

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    // Twice, as an install that runs its migrations again.
    { input: `SET client_min_messages = warning;\nBEGIN;\n${MIGRATION}\n${MIGRATION}\n${SEED}\n${sql}\nROLLBACK;\n`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
  ).trim();
}

test("one row a child, with what the awards and a parent's changes add up to", () => {
  expect(psql(`${as("authenticated", FAMILY)} SELECT person_id, points FROM todo_point_totals;`)).toBe(`${id("a1")}|2900`);
});

test("another family's points are not in it, whoever asks for them", () => {
  expect(psql(`${as("authenticated", FAMILY)} SELECT count(*) FROM todo_point_totals WHERE family_id = '${OTHER}';`)).toBe("0");
  expect(psql(`${as("authenticated", OTHER)} SELECT person_id, points FROM todo_point_totals;`)).toBe(`${id("b1")}|7`);
});

test("the server reads every family's, and a request without a family token none", () => {
  expect(psql(`${as("service_role", FAMILY)} SELECT points FROM todo_point_totals WHERE family_id = '${OTHER}' AND person_id = '${id("b1")}';`)).toBe("7");
  expect(psql(`SELECT string_agg(r || ':' || p, ',' ORDER BY r, p)
    FROM unnest(ARRAY['anon','authenticated','service_role']) r, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p
   WHERE has_table_privilege(r, 'public.todo_point_totals', p);`)).toBe("authenticated:SELECT,service_role:SELECT");
});
