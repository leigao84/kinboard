import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { acquireWholeDatabase, dbContainer, releaseWholeDatabase } from "./whole-database";

/**
 * Two people editing one recipe (migrations/143_recipe_edits_keep_both.sql):
 * save_recipe_edit() writes an edit whole and only on the recipe it was
 * worked out against, and a tab of the previous version, which writes the
 * tables itself, cannot undo what another device saved with it. A restored
 * recipe is nobody's edit (146_recipes_restored_unedited.sql).
 *
 * Against the stack's database, in a family of its own, removed afterwards.
 * Needs a running stack: FAMILY_CODE says there is one (e2e.yml sets it).
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");
test.describe.configure({ mode: "serial" });

const MIGRATION = ["143_recipe_edits_keep_both.sql", "146_recipes_restored_unedited.sql"]
  .map((file) => readFileSync(join(process.cwd(), "docker", "migrations", file), "utf8"))
  .join("\n");
const id = (tail: string) => `c1a0de00-0143-4000-8000-0000000000${tail}`;
const FAMILY = id("f1");
const OTHER_FAMILY = id("f2");
const A = id("d1");
const B = id("d2");
const RECIPE = id("a1");
const MEHL = id("b1");
const SALZ = id("b2");
const HEFE = id("b3");
const REFUSED = /changed on another device in the meantime/;

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
  ).trim();
}

/** One request as PostgREST runs it, from this device (none: the server). */
function as(device: string | null, sql: string, family = FAMILY): { ok: boolean; out: string } {
  const claims = JSON.stringify(device ? { family_id: family, device_id: device } : { role: "service_role" });
  try {
    const out = psql(`BEGIN;
      DO $$ BEGIN PERFORM set_config('request.jwt.claims', '${claims}', true); END $$;
      SET LOCAL ROLE ${device ? "authenticated" : "service_role"};
      ${sql}
      COMMIT;`);
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: String((e as { stderr?: string }).stderr ?? e) };
  }
}

function purge() {
  psql(`SELECT set_config('kinboard.hard_delete', 'on', false), set_config('tiedenwerk.hard_delete', 'on', false);
    DELETE FROM recipes WHERE family_id IN ('${FAMILY}', '${OTHER_FAMILY}');
    DELETE FROM families WHERE id IN ('${FAMILY}', '${OTHER_FAMILY}');`);
}

function purgeRecipe(recipe: string) {
  psql(`SELECT set_config('kinboard.hard_delete', 'on', false), set_config('tiedenwerk.hard_delete', 'on', false);
    DELETE FROM recipes WHERE id = '${recipe}'; DELETE FROM recipe_tags WHERE family_id = '${FAMILY}';`);
}

const rev = () => psql(`SELECT content_rev FROM recipes WHERE id = '${RECIPE}'`);
const lines = () =>
  psql(`SELECT string_agg(concat_ws(' ', quantity::float, unit, name), ', ' ORDER BY sort_order) FROM recipe_ingredients WHERE recipe_id = '${RECIPE}'`);
const title = () => psql(`SELECT title FROM recipes WHERE id = '${RECIPE}'`);
const save = (device: string, at: string, fields: object, ingredients: object = {}, add: string[] = [], remove: string[] = []) => {
  const list = (names: string[]) => `ARRAY[${names.map((n) => `'${n}'`).join(",")}]::text[]`;
  return as(device, `SELECT save_recipe_edit('${RECIPE}', '${at}', '${JSON.stringify(fields)}', '${JSON.stringify(ingredients)}', ${list(add)}, ${list(remove)});`);
};

test.beforeEach(acquireWholeDatabase);
test.beforeEach(() => {
  psql(MIGRATION);
  psql(MIGRATION); // twice, as a re-run would
  purge();
  psql(`INSERT INTO families (id, name, join_code, setup_completed) VALUES
      ('${FAMILY}', 'claude-recipe-edits', 'CLAUDERCP143', true), ('${OTHER_FAMILY}', 'claude-recipe-other', 'CLAUDERCP144', true);
    INSERT INTO recipes (id, family_id, title, created_at) VALUES ('${RECIPE}', '${FAMILY}', 'Brot', now() - interval '1 week');
    INSERT INTO recipe_ingredients (id, recipe_id, name, quantity, unit, sort_order) VALUES
      ('${MEHL}', '${RECIPE}', 'Mehl', 500, 'g', 0), ('${SALZ}', '${RECIPE}', 'Salz', 1, 'TL', 1);
    UPDATE recipes SET is_favorite = false WHERE id = '${RECIPE}';`);
  // The rows above are an old recipe nobody has touched lately.
  psql(`ALTER TABLE recipes DISABLE TRIGGER USER;
    UPDATE recipes SET content_changed_at = NULL, content_changed_by = NULL, content_inserted_at = NULL, updated_at = now() - interval '1 week' WHERE id = '${RECIPE}';
    ALTER TABLE recipes ENABLE TRIGGER USER;`);
});
test.afterEach(() => {
  purge();
  releaseWholeDatabase();
});

test("the mark changes with the text, the ingredients and the tags, not with a heart", () => {
  const seen = [rev()];
  const next = (sql: string) => {
    const res = as(A, sql);
    expect(res.ok, res.out).toBe(true);
    seen.push(rev());
  };
  next(`UPDATE recipes SET is_favorite = true WHERE id = '${RECIPE}';`);
  expect(seen[1]).toBe(seen[0]);
  next(`UPDATE recipes SET title = 'Brot 2' WHERE id = '${RECIPE}';`);
  next(`UPDATE recipe_ingredients SET quantity = 600 WHERE id = '${MEHL}';`);
  next(`DELETE FROM recipe_ingredients WHERE id = '${SALZ}';`);
  next(`INSERT INTO recipe_ingredients (recipe_id, name) VALUES ('${RECIPE}', 'Wasser');`);
  next(`WITH t AS (INSERT INTO recipe_tags (family_id, name) VALUES ('${FAMILY}', 'claude-tag') RETURNING id)
    INSERT INTO recipe_tag_assignments SELECT '${RECIPE}', id FROM t;`);
  expect(new Set(seen).size).toBe(6);
});

test("an edit is saved whole on the recipe it was worked out against", () => {
  const at = rev();
  const saved = save(A, at, { title: "Sauerteig", description: null, instructions: [{ step: 1, text: "Kneten." }] }, {
    deletes: [SALZ],
    updates: [{ id: MEHL, patch: { quantity: 600 } }],
    inserts: [{ name: "Wasser", quantity: 300, unit: "ml", notes: null, group_name: null, category: null, sort_order: 1 }],
  }, ["claude-Brot"]);
  expect(saved).toEqual({ ok: true, out: "saved" });
  expect(title()).toBe("Sauerteig");
  expect(lines()).toBe("600 g Mehl, 300 ml Wasser");
  expect(psql(`SELECT instructions -> 0 ->> 'text' FROM recipes WHERE id = '${RECIPE}'`)).toBe("Kneten.");
  // Another device's save, worked out against the recipe before: nothing written.
  expect(save(B, at, { title: "Zopf" }, { deletes: [MEHL] })).toEqual({ ok: true, out: "changed" });
  expect([title(), lines()]).toEqual(["Sauerteig", "600 g Mehl, 300 ml Wasser"]);
  // Worked out again, it goes in, although the other device changed the recipe a moment ago.
  expect(save(B, rev(), { title: "Zopf" }, {}, ["CLAUDE-brot", "claude-Neu"], []).out).toBe("saved");
  expect(title()).toBe("Zopf");
  const tags = () => psql(`SELECT string_agg(t.name, ',' ORDER BY lower(t.name)) FROM recipe_tag_assignments JOIN recipe_tags t ON t.id = tag_id WHERE recipe_id = '${RECIPE}'`);
  expect(tags()).toBe("claude-Brot,claude-Neu");
  expect(save(A, rev(), {}, {}, [], ["claude-BROT"]).out).toBe("saved");
  expect(tags()).toBe("claude-Neu");
});

test("a save that fails half-way leaves nothing behind", () => {
  const res = save(A, rev(), { title: "Halb" }, { deletes: [SALZ], inserts: [{ name: null }] });
  expect(res.ok).toBe(false);
  expect([title(), lines()]).toEqual(["Brot", "500 g Mehl, 1 TL Salz"]);
});

test("another family, and a recipe in the bin, are out of reach", () => {
  expect(as(A, `SELECT save_recipe_edit('${RECIPE}', '${rev()}', '{"title":"X"}', '{}', '{}', '{}');`, OTHER_FAMILY).out).toBe("gone");
  as(A, `DELETE FROM recipes WHERE id = '${RECIPE}';`);
  expect(save(A, rev(), { title: "X" }).out).toBe("gone");
  expect(title()).toBe("Brot");
});

test("a tab of the previous version cannot undo another device's change", () => {
  // B, on this version, adds yeast and corrects the flour.
  expect(save(B, rev(), {}, {
    updates: [{ id: MEHL, patch: { quantity: 600 } }],
    inserts: [{ name: "Hefe", quantity: 1, unit: "Packung", sort_order: 2 }],
  }).out).toBe("saved");
  const now = "600 g Mehl, 1 TL Salz, 1 Packung Hefe";
  // What the old page sends for a form opened before that: each its own request.
  for (const sql of [
    `UPDATE recipes SET title = 'Zopf' WHERE id = '${RECIPE}';`,
    `UPDATE recipes SET instructions = '[{"step":1,"text":"Backen."}]' WHERE id = '${RECIPE}';`,
    `DELETE FROM recipe_ingredients WHERE recipe_id = '${RECIPE}' AND name = 'Hefe';`,
    `UPDATE recipe_ingredients SET quantity = 500 WHERE id = '${MEHL}';`,
    `INSERT INTO recipe_ingredients (recipe_id, name) VALUES ('${RECIPE}', 'Wasser');`,
  ]) {
    const res = as(A, sql);
    expect(res.ok, sql).toBe(false);
    expect(res.out, sql).toMatch(REFUSED);
  }
  expect([title(), lines()]).toEqual(["Brot", now]);
  // The heart and the bin are nobody's edit.
  expect(as(A, `UPDATE recipes SET is_favorite = true WHERE id = '${RECIPE}';`).ok).toBe(true);
  // The device that changed it goes on, in an old tab too.
  expect(as(B, `UPDATE recipes SET title = 'Zopf' WHERE id = '${RECIPE}';`).ok).toBe(true);
  expect(as(A, `DELETE FROM recipes WHERE id = '${RECIPE}';`).ok).toBe(true);
});

test("on the previous version, as after a rollback, devices edit each other's recipes", () => {
  const at = rev();
  for (const [device, sql] of [
    [A, `UPDATE recipes SET title = 'Zopf' WHERE id = '${RECIPE}';`],
    [A, `UPDATE recipe_ingredients SET quantity = 450 WHERE id = '${MEHL}';`],
    [B, `UPDATE recipes SET title = 'Brot 2' WHERE id = '${RECIPE}';`],
    [B, `DELETE FROM recipe_ingredients WHERE id = '${SALZ}';`],
    [A, `INSERT INTO recipe_ingredients (recipe_id, name, sort_order) VALUES ('${RECIPE}', 'Wasser', 2);`],
  ] as const) {
    const res = as(device, sql);
    expect(res.ok, `${sql} ${res.out}`).toBe(true);
  }
  expect([title(), lines()]).toEqual(["Brot 2", "450 g Mehl, Wasser"]);
  // This version's page notices such a change all the same.
  expect(save(B, at, { title: "Zopf" }).out).toBe("changed");
});

test("what this version saved is closed to another device's old page for a day, not longer", () => {
  expect(save(A, rev(), { title: "Zopf" }).out).toBe("saved");
  // Its own old page goes on, and does not open the recipe to the others.
  expect(as(A, `UPDATE recipes SET title = 'Zopf 2' WHERE id = '${RECIPE}';`).ok).toBe(true);
  const old = `UPDATE recipes SET title = 'Brot' WHERE id = '${RECIPE}';`;
  expect(as(B, old).out).toMatch(REFUSED);
  psql(`ALTER TABLE recipes DISABLE TRIGGER USER;
    UPDATE recipes SET content_changed_at = now() - interval '25 hours' WHERE id = '${RECIPE}';
    ALTER TABLE recipes ENABLE TRIGGER USER;`);
  expect(as(B, old).ok).toBe(true);
});

test("a new recipe with its ingredients is nobody's change yet, and can be edited by all", () => {
  const created = as(A, `INSERT INTO recipes (id, family_id, title, content_changed_at) VALUES ('${HEFE}', '${FAMILY}', 'Neu', 'infinity');
    INSERT INTO recipe_ingredients (recipe_id, name) VALUES ('${HEFE}', 'Wasser');`);
  expect(created.ok, created.out).toBe(true);
  expect(as(B, `UPDATE recipes SET title = 'Neuer' WHERE id = '${HEFE}';`).ok).toBe(true);
});

test("a restored recipe keeps its age and is nobody's change; what the server adds to an old one is", () => {
  const old = `INSERT INTO recipes (id, family_id, title, created_at) VALUES ('${HEFE}', '${FAMILY}', 'Alt', now() - interval '1 week');`;
  const parts = `INSERT INTO recipe_ingredients (recipe_id, name) VALUES ('${HEFE}', 'Wasser');
    WITH t AS (INSERT INTO recipe_tags (family_id, name) VALUES ('${FAMILY}', 'claude-alt') RETURNING id)
    INSERT INTO recipe_tag_assignments SELECT '${HEFE}', id FROM t;`;
  const added = `INSERT INTO recipe_ingredients (recipe_id, name) VALUES ('${HEFE}', 'Salz');`;
  const everyoneEdits = () => {
    expect(psql(`SELECT content_changed_at IS NULL, created_at < now() - interval '6 days' FROM recipes WHERE id = '${HEFE}'`)).toBe("t|t");
    for (const device of [A, B]) {
      const res = as(device, `UPDATE recipes SET title = 'Neuer ${device}' WHERE id = '${HEFE}';`);
      expect(res.ok, res.out).toBe(true);
    }
  };
  // As src/lib/backup/restore-db.ts writes them: in one transaction.
  const restored = as(null, `DO $$ BEGIN PERFORM set_config('kinboard.restore', 'on', true); END $$; ${old} ${parts}`);
  expect(restored.ok, restored.out).toBe(true);
  everyoneEdits();
  // As the previous version's importer does, after a rollback: each table in a
  // request of its own, and nothing says that it is a restore.
  purgeRecipe(HEFE);
  for (const sql of [old, parts, added]) {
    const res = as(null, sql);
    expect(res.ok, res.out).toBe(true);
  }
  everyoneEdits();
  // Two minutes later it is an old recipe like any other: the server's ingredient counts.
  psql(`ALTER TABLE recipes DISABLE TRIGGER USER;
    UPDATE recipes SET content_inserted_at = now() - interval '2 minutes' WHERE id = '${HEFE}';
    ALTER TABLE recipes ENABLE TRIGGER USER;`);
  // Nobody sets the time by hand.
  expect(as(null, `UPDATE recipes SET content_inserted_at = 'infinity', title = title WHERE id = '${HEFE}';`).ok).toBe(true);
  expect(as(null, added).ok).toBe(true);
  expect(as(B, `UPDATE recipes SET title = 'Zopf' WHERE id = '${HEFE}';`).out).toMatch(REFUSED);
});

test("the server's writes are never refused; a kept picture is no change, an assistant's edit is", () => {
  expect(as(A, `UPDATE recipes SET title = 'Zopf' WHERE id = '${RECIPE}';`).ok).toBe(true);
  const at = rev();
  expect(as(null, `UPDATE recipes SET image_url = '/x.jpg' WHERE id = '${RECIPE}';`).ok).toBe(true);
  expect(rev()).not.toBe(at);
  expect(as(A, `UPDATE recipes SET title = 'Zopf 2' WHERE id = '${RECIPE}';`).ok).toBe(true);
  expect(as(null, `UPDATE recipes SET title = 'Zopf 3' WHERE id = '${RECIPE}';`).ok).toBe(true);
  expect(as(A, `UPDATE recipes SET title = 'Zopf' WHERE id = '${RECIPE}';`).out).toMatch(REFUSED);
});

test("an ingredient's change does not move the recipe's updated_at", () => {
  const at = psql(`SELECT updated_at FROM recipes WHERE id = '${RECIPE}'`);
  expect(as(A, `UPDATE recipe_ingredients SET quantity = 450 WHERE id = '${MEHL}';`).ok).toBe(true);
  expect(psql(`SELECT updated_at FROM recipes WHERE id = '${RECIPE}'`)).toBe(at);
});
