import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { acquireWholeDatabase, dbContainer, releaseWholeDatabase } from "./whole-database";

/**
 * A media player's rows are written by the server only
 * (migrations/164_music_assistant.sql): which players the family uses and
 * whether assistants may control them (`config.mcp`) are behind the settings
 * PIN in /api/media-players. A family token going straight to /rest/v1 must
 * not change them, add a player or delete one. It still reads them.
 *
 * Against the stack's database, in a family of its own, removed afterwards.
 * Needs a running stack: FAMILY_CODE says there is one (e2e.yml sets it).
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");
test.describe.configure({ mode: "serial" });

// The privileges are the whole database's: every test holds the
// whole-database lock and applies 164 first, as migrate.sh would.
const MIGRATION = readFileSync(join(process.cwd(), "docker", "migrations", "164_music_assistant.sql"), "utf8");
test.beforeEach(acquireWholeDatabase);
test.beforeEach(() => {
  psql(MIGRATION);
});
test.afterEach(releaseWholeDatabase);

const FAMILY = "c1a0de00-0164-4000-8000-00000000f001";
const PLAYER = "c1a0de00-0164-4000-8000-00000000aa01";

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
  ).trim();
}

/** The statement as a family token runs it: the role and the family_id claim PostgREST sets. */
function asFamily(role: "authenticated" | "anon", sql: string): { ok: boolean; out: string } {
  try {
    const out = psql(`BEGIN;
      SELECT set_config('request.jwt.claims', '{"family_id":"${FAMILY}"}', true);
      SET LOCAL ROLE ${role};
      ${sql}
      COMMIT;`);
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: String((e as { stderr?: string }).stderr ?? e) };
  }
}

function purge() {
  psql(`SELECT set_config('kinboard.hard_delete', 'on', false);
    DELETE FROM media_players WHERE family_id = '${FAMILY}';
    DELETE FROM families WHERE id = '${FAMILY}';`);
}

const config = () => psql(`SELECT config::text FROM media_players WHERE id = '${PLAYER}'`);

test.beforeAll(() => {
  purge();
  psql(`INSERT INTO families (id, name, join_code, setup_completed) VALUES ('${FAMILY}', 'claude-media-lockdown', 'CLAUDEMLOCK1', true);
    INSERT INTO media_players (id, family_id, driver, nickname, config) VALUES
      ('${PLAYER}', '${FAMILY}', 'music_assistant', 'claude-media-lockdown', '{"mcp": false, "player_id": "kitchen", "server_id": "test"}');`);
});

test.afterAll(() => {
  purge();
  expect(psql(`SELECT count(*) FROM families WHERE id = '${FAMILY}'`)).toBe("0");
});

test("the privileges: the browser roles keep SELECT only", () => {
  for (const role of ["anon", "authenticated"]) {
    for (const priv of ["INSERT", "UPDATE", "DELETE"]) {
      expect(psql(`SELECT has_table_privilege('${role}', 'public.media_players', '${priv}')`), `${role} ${priv}`).toBe("f");
    }
  }
  expect(psql(`SELECT has_table_privilege('authenticated', 'public.media_players', 'SELECT')`)).toBe("t");
  expect(psql(`SELECT has_table_privilege('service_role', 'public.media_players', 'UPDATE')`)).toBe("t");
});

test("a family token cannot switch assistant access on", () => {
  const before = config();
  const on = asFamily("authenticated", `UPDATE media_players SET config = config || '{"mcp": true}'::jsonb WHERE id = '${PLAYER}';`);
  expect(on.ok).toBe(false);
  expect(on.out).toContain("permission denied for table media_players");
  expect(config()).toBe(before);
});

test("a family token cannot delete the player or add one", () => {
  const del = asFamily("authenticated", `DELETE FROM media_players WHERE id = '${PLAYER}';`);
  expect(del.ok).toBe(false);
  expect(del.out).toContain("permission denied for table media_players");
  const add = asFamily("authenticated",
    `INSERT INTO media_players (family_id, driver, nickname, config) VALUES ('${FAMILY}', 'music_assistant', 'claude-x', '{"mcp": true}');`);
  expect(add.ok).toBe(false);
  expect(psql(`SELECT count(*) FROM media_players WHERE family_id = '${FAMILY}'`)).toBe("1");
});

test("the server's role still writes, as /api/media-players does", () => {
  psql(`BEGIN; SET LOCAL ROLE service_role;
    INSERT INTO media_players (family_id, driver, nickname, config) VALUES ('${FAMILY}', 'home_assistant', 'claude-srv', '{}');
    UPDATE media_players SET position = 3 WHERE family_id = '${FAMILY}' AND nickname = 'claude-srv';
    DELETE FROM media_players WHERE family_id = '${FAMILY}' AND nickname = 'claude-srv';
    COMMIT;`);
  expect(psql(`SELECT count(*) FROM media_players WHERE family_id = '${FAMILY}'`)).toBe("1");
});

test("a family token still reads its players", () => {
  const read = asFamily("authenticated", `SELECT nickname FROM media_players WHERE id = '${PLAYER}';`);
  expect(read.ok, read.out).toBe(true);
  expect(read.out).toContain("claude-media-lockdown");
});

test("the migration runs again and changes nothing", () => {
  const grants = () => psql(`SELECT string_agg(grantee || ':' || privilege_type, ',' ORDER BY grantee, privilege_type)
    FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'media_players' AND grantee IN ('anon', 'authenticated')`);
  const before = grants();
  psql(MIGRATION);
  psql(MIGRATION);
  expect(grants()).toBe(before);
});
