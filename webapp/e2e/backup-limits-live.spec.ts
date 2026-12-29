import { test, expect } from "@playwright/test";
import { ownFiles } from "./helpers/own-files";
import { hasServiceKey } from "./helpers/service-key";
import { allowNewFamilies, lanPeer } from "./helpers/test-peer";
import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { createAdminClient } from "../src/lib/db/server";
import { SESSION_COOKIE } from "../src/lib/session";
import { POST as createFamily } from "../src/app/api/session/create/route";
import { GET as exportBackup } from "../src/app/api/export/route";
import { GET as exportArchive, HEAD as checkArchive } from "../src/app/api/export/archive/route";
import { POST as importBackup } from "../src/app/api/import/route";
import { POST as importArchive } from "../src/app/api/import/archive/route";
import { MAX_JSON_BYTES } from "../src/lib/backup/archive";

/**
 * The family backup at sizes a household reaches (#905), by the real routes
 * against a real PostgREST: more recipes than fit into one query (it failed
 * from about 410 on), and more data than the 25 MB a restore used to accept,
 * which downloaded without a word and could not be restored.
 *
 * Needs a stack like restore-series-live.spec.ts. Every family it makes is
 * deleted again by its id, its device by its exact hardware id.
 */

const HAS_STACK = hasServiceKey() && !!(process.env.POSTGREST_URL || process.env.SUPABASE_URL);
test.skip(!HAS_STACK, "needs a service-role key and POSTGREST_URL for a running stack");
test.describe.configure({ mode: "serial" });
allowNewFamilies();
ownFiles("backup-limits");

const NAME = `claude-backup-limits-${Date.now()}`;
const RECIPES = 450;
const made: string[] = [];
let db: any;
let familyId = "";
let cookie = "";

function req(path: string, method = "GET", body?: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    headers: { "content-type": "application/json", ...lanPeer("10.96"), ...(cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {}) },
  });
}

async function insert(table: string, rows: Record<string, unknown>[]) {
  const { error } = await db.from(table).insert(rows);
  expect(error, `${table}: ${error?.message}`).toBeNull();
}

async function count(table: string, id: string) {
  const { count: n, error } = await db.from(table).select("*", { count: "exact", head: true }).eq("family_id", id);
  expect(error).toBeNull();
  return n;
}

test.beforeAll(async () => {
  db = createAdminClient();
  const res = await createFamily(req("/api/session/create", "POST", { familyName: NAME, deviceName: NAME, hardwareId: NAME }));
  const json = await res.json();
  if (json.family?.id) made.push(json.family.id);
  expect(res.status, JSON.stringify(json)).toBe(200);
  familyId = json.family.id;
  cookie = res.cookies.get(SESSION_COOKIE)?.value as string;
});

/** What the restore says about it, by the real import; the family it makes is deleted at the end. */
async function restoredNotices(doc: string) {
  const res = await importBackup(
    new NextRequest("http://localhost:3000/api/import", {
      method: "POST",
      body: doc,
      headers: { "content-type": "application/json", ...lanPeer("10.96") },
    }),
  );
  const restored = await res.json();
  if (restored.family_id) made.push(restored.family_id);
  expect(res.status, JSON.stringify(restored)).toBe(200);
  return restored.notices;
}

test.afterAll(async () => {
  if (!db) return;
  try {
    for (const id of made) await db.rpc("delete_family", { p_family_id: id });
  } finally {
    await db.from("devices").delete().eq("hardware_id", NAME);
  }
});

test("a restore says how many integrations to connect again, from the backup the app made itself", async () => {
  const day = 24 * 60 * 60 * 1000;
  await insert("settings", [
    { family_id: familyId, key: "home_assistant", value: { base_url: "http://ha.claude.invalid" } },
    { family_id: familyId, key: "immich", value: { url: "http://immich.claude.invalid" } },
  ]);
  await insert("integration_secrets", [
    { family_id: familyId, key: "home_assistant", value: { access_token: "claude-secret-1" } },
    { family_id: familyId, key: "immich", value: { api_key: "claude-secret-2" } },
    { family_id: familyId, key: `caldav:${randomUUID()}`, value: { username: "claude", password: "claude-secret-3" } },
    // Disconnected, and two that are no connection.
    { family_id: familyId, key: "unsplash", value: { access_key: "" } },
    { family_id: familyId, key: "calendar_feed", value: { token: "claude-secret-4" } },
    { family_id: familyId, key: "settings_pin", value: { pin: "claude-secret-5" } },
  ]);
  await insert("integration_tokens", [
    { family_id: familyId, name: "claude live", token_hash: `${NAME}-1`, scopes: [] },
    { family_id: familyId, name: "claude revoked", token_hash: `${NAME}-2`, scopes: [], revoked_at: new Date().toISOString() },
    { family_id: familyId, name: "claude expired", token_hash: `${NAME}-3`, scopes: [], expires_at: new Date(Date.now() - day).toISOString() },
  ]);
  try {
    const res = await exportBackup(req(`/api/export?family_id=${familyId}`));
    expect(res.status).toBe(200);
    const doc = await res.text();
    expect(doc, "names only, no credential").not.toContain("claude-secret");
    expect(await restoredNotices(doc)).toEqual([{ kind: "reconnect", count: 4 }]);
  } finally {
    for (const table of ["settings", "integration_secrets", "integration_tokens"]) await db.from(table).delete().eq("family_id", familyId);
  }
  // And nothing to say about a family that had none.
  expect(await restoredNotices(await (await exportBackup(req(`/api/export?family_id=${familyId}`))).text())).toEqual([]);
});

test("a family with several hundred recipes gets a backup with every ingredient and tag in it", async () => {
  const ids = Array.from({ length: RECIPES }, () => randomUUID());
  const tag = randomUUID();
  await insert("recipes", ids.map((id, i) => ({ id, family_id: familyId, title: `claude recipe ${i}` })));
  await insert("recipe_ingredients", ids.flatMap((recipe_id) => ["flour", "water", "salt"].map((name) => ({ recipe_id, name }))));
  await insert("recipe_tags", [{ id: tag, family_id: familyId, name: "claude" }]);
  await insert("recipe_tag_assignments", ids.map((recipe_id) => ({ recipe_id, tag_id: tag })));

  const res = await exportBackup(req(`/api/export?family_id=${familyId}`));
  expect(res.status).toBe(200);
  const { data } = await res.json();
  expect(data.recipes).toHaveLength(RECIPES);
  expect(new Set(data.recipe_ingredients.map((r: { id: string }) => r.id)).size).toBe(3 * RECIPES);
  expect(data.recipe_ingredients).toHaveLength(3 * RECIPES);
  expect(new Set(data.recipe_tag_assignments.map((r: { recipe_id: string }) => r.recipe_id))).toEqual(new Set(ids));
});

test("more than 25 MB of data: the .json says so instead of downloading, the .zip restores", async () => {
  test.setTimeout(180_000);
  const notes = 27;
  for (let i = 0; i < notes; i++) await insert("notes", [{ family_id: familyId, content: "x".repeat(1024 * 1024) }]);

  const json = await exportBackup(req(`/api/export?family_id=${familyId}`));
  expect(json.status).toBe(413);
  expect(await json.json()).toMatchObject({ error: "backup_too_large" });

  const check = await checkArchive(req(`/api/export/archive?family_id=${familyId}`, "HEAD"));
  expect(check.status).toBe(200);
  expect(check.body, "asking reads and sends no file").toBeNull();

  const zip = await exportArchive(req(`/api/export/archive?family_id=${familyId}`));
  expect(zip.status).toBe(200);
  const bytes = new Uint8Array(await zip.arrayBuffer());
  expect(bytes.length).toBeGreaterThan(MAX_JSON_BYTES);
  const res = await importArchive(
    new NextRequest("http://localhost:3000/api/import/archive", {
      method: "POST",
      body: bytes,
      headers: { "content-type": "application/zip", ...lanPeer("10.96"), cookie: `${SESSION_COOKIE}=${cookie}` },
    }),
  );
  const restored = await res.json();
  if (restored.family_id) made.push(restored.family_id);
  expect(res.status, JSON.stringify(restored)).toBe(200);
  expect(restored.notices).toEqual([]);
  expect(await count("notes", restored.family_id)).toBe(notes);
  expect(await count("recipes", restored.family_id)).toBe(RECIPES);
});
