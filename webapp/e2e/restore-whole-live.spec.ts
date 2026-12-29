import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import postgres from "postgres";
import { NextRequest } from "next/server";
import { hasServiceKey } from "./helpers/service-key";
import { allowNewFamilies, lanPeer } from "./helpers/test-peer";
import { createAdminClient } from "../src/lib/db/server";
import { SESSION_COOKIE } from "../src/lib/session";
import { filesRoot, putObject, removeObjects } from "../src/lib/files/store";
import { FamilyAppearedError, writeRestoredFamily } from "../src/lib/backup/restore-db";
import { zipChunks } from "../src/lib/backup/zip";
import { PART_BYTES } from "../src/lib/backup/upload";
import { POST as createFamily } from "../src/app/api/session/create/route";
import { GET as exportBackup } from "../src/app/api/export/route";
import { GET as exportArchive } from "../src/app/api/export/archive/route";
import { POST as importBackup } from "../src/app/api/import/route";
import { POST as importArchive } from "../src/app/api/import/archive/route";
import { POST as importPart } from "../src/app/api/import/archive/parts/route";

/**
 * A restore brings back the whole family or nothing (#905), by the real
 * routes against a real database:
 *  - cut off part-way, by the database closing its connection and by the
 *    process being killed (SIGKILL), it leaves no family, no row and no
 *    photo behind, and the next try works;
 *  - a family that was there before is the same to the byte afterwards;
 *  - chores keep whose turn it is, their week and an open turn;
 *  - a backup from a newer version is refused, one from before the version
 *    was written restores, and an unknown part is named rather than dropped;
 *  - an archive sent in parts restores like one sent whole.
 *
 * Needs a stack like restore-series-live.spec.ts, and the database's own port
 * (POSTGRES_PASSWORD). Every family it makes is deleted again by its id.
 */

const HAS_STACK = hasServiceKey() && !!process.env.POSTGREST_URL && !!process.env.POSTGRES_PASSWORD;
const CHILD_DOCUMENT = process.env.RESTORE_CHILD_DOCUMENT;
test.skip(!HAS_STACK || !process.env.FILES_DIR, "needs a service-role key, POSTGREST_URL, POSTGRES_PASSWORD and FILES_DIR for a running stack");
test.describe.configure({ mode: "serial" });
allowNewFamilies();

function req(path: string, method = "GET", body?: BodyInit, cookie?: string): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    body,
    headers: { "content-type": "application/json", ...lanPeer("10.94"), ...(cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {}) },
  });
}

// The process the SIGKILL test kills: this file again, restoring one backup.
if (CHILD_DOCUMENT) {
  test("child: restores until it is killed", async () => {
    test.setTimeout(120_000);
    await importBackup(req("/api/import", "POST", await readFile(CHILD_DOCUMENT, "utf8")));
  });
} else {
  const NAME = `claude-restore-whole-${Date.now()}`;
  const made: string[] = [];
  let sql: postgres.Sql;
  let source: { id: string; cookie: string; anna: string; ben: string; cleo: string };
  let backup: any;

  // The restore meter is in-process and counts on Date.now: one restore a minute.
  const realNow = Date.now;
  let clockShift = 0;
  const aMinuteLater = () => {
    clockShift += 61_000;
    Date.now = () => realNow() + clockShift;
  };

  async function restore(payload: unknown, cookie?: string) {
    aMinuteLater();
    const res = await importBackup(req("/api/import", "POST", JSON.stringify(payload), cookie));
    const json = await res.json();
    if (json.family_id) made.push(json.family_id);
    return { status: res.status, json };
  }

  /**
   * Every row of a family, in every table that names one, as one hash per
   * table. Without the queue the stack's own scheduler works off meanwhile.
   */
  async function fingerprint(familyId: string) {
    const tables = await sql<{ name: string }[]>`
      SELECT c.table_name AS name FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
      WHERE c.table_schema = 'public' AND c.column_name = 'family_id' AND t.table_type = 'BASE TABLE'
        AND c.table_name NOT IN ('scheduled_notifications', 'notification_logs') ORDER BY 1`;
    const hashes: Record<string, string> = {};
    for (const { name } of tables) {
      const [row] = await sql.unsafe(
        `SELECT count(*) || ':' || coalesce(md5(string_agg(t::text, '|' ORDER BY t::text)), '') AS hash FROM public."${name}" t WHERE family_id = $1`,
        [familyId],
      );
      hashes[name] = row.hash;
    }
    const [events] = await sql`SELECT count(*) || ':' || coalesce(md5(string_agg(e::text, '|' ORDER BY e::text)), '') AS hash
      FROM public.events e JOIN public.calendars c ON c.id = e.calendar_id WHERE c.family_id = ${familyId}`;
    const [family] = await sql`SELECT md5(f::text) AS hash FROM public.families f WHERE id = ${familyId}`;
    return { ...hashes, events: events.hash, family: family.hash };
  }

  const familiesNamed = async (name: string) => (await sql`SELECT id FROM public.families WHERE name = ${name}`).map((r) => r.id as string);

  const photoFolders = async () => (await readdir(join(filesRoot()!, "family-photos")).catch(() => [] as string[])).sort();

  /** The backup, large enough to be caught in the middle. */
  function large(name: string) {
    const doc = structuredClone(backup);
    doc.family.name = name;
    doc.data.recipes = Array.from({ length: 30_000 }, (_, i) => ({
      id: crypto.randomUUID(), family_id: doc.family.id, title: `claude-recipe-${i}`, instructions: "x".repeat(300),
    }));
    return doc;
  }

  /** The process id of a restore that has written rows it has not committed, once there is one. */
  async function restoreInTheMiddle(): Promise<number> {
    for (const end = realNow() + 60_000; realNow() < end; ) {
      const [row] = await sql`SELECT pid FROM pg_stat_activity
        WHERE application_name = 'tiedenwerk-restore' AND query LIKE 'INSERT INTO public."recipes"%' LIMIT 1`;
      if (row) return row.pid;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error("the restore was never seen in the middle");
  }

  test.beforeAll(async () => {
    sql = postgres({
      host: process.env.POSTGRES_HOST || "localhost",
      port: Number(process.env.POSTGRES_PORT || 5432),
      user: "postgres",
      password: process.env.POSTGRES_PASSWORD,
      database: "postgres",
      max: 1,
      onnotice: () => {},
    });
    // For a database that predates it; a stack has it already.
    const [{ known }] = await sql`SELECT prosrc LIKE '%kinboard.restore%' AS known FROM pg_proc WHERE proname = 'todo_schedule_insert'`;
    if (!known) await sql.unsafe(await readFile("docker/migrations/140_todo_schedule_restore.sql", "utf8"));
    const res = await createFamily(req("/api/session/create", "POST", JSON.stringify({ familyName: NAME, deviceName: NAME, hardwareId: NAME })));
    const json = await res.json();
    if (json.family?.id) made.push(json.family.id);
    expect(res.status, JSON.stringify(json)).toBe(200);
    const id = json.family.id as string;
    const cookie = res.cookies.get(SESSION_COOKIE)?.value as string;
    const people = await sql`INSERT INTO public.people (family_id, name, color)
      VALUES (${id}, 'claude-anna', '#111111'), (${id}, 'claude-ben', '#222222'), (${id}, 'claude-cleo', '#333333') RETURNING id, name`;
    const [anna, ben, cleo] = ["anna", "ben", "cleo"].map((n) => people.find((p) => p.name === `claude-${n}`)!.id as string);
    source = { id, cookie, anna, ben, cleo };

    // In the middle of things, as chores are after some weeks: time cannot be
    // moved in a database, so the schedules are, with the trigger stepped
    // aside as the quarter-hourly pass steps it aside.
    await sql`INSERT INTO public.settings (family_id, key, value) VALUES (${id}, 'timezone', '"UTC"')`;
    await sql`INSERT INTO public.todos (family_id, title, recurrence, rotation_person_ids, track_completion) VALUES
      (${id}, 'claude-bins', 'weekly', ${[anna, ben, cleo]}::uuid[], true),
      (${id}, 'claude-windows', 'biweekly', NULL, true),
      (${id}, 'claude-edited', 'weekly', ${[anna, ben]}::uuid[], false)`;
    await sql.begin(async (tx) => {
      await tx`SELECT set_config('kinboard.todo_system', 'on', true)`;
      await tx`UPDATE public.todos SET schedule_start_day = current_date - 9, schedule_anchor_day = current_date - 9,
        tracking_started_day = current_date - 9, rotation_offset = 1, person_id = ${cleo} WHERE family_id = ${id} AND title = 'claude-bins'`;
      await tx`UPDATE public.todos SET schedule_start_day = current_date - 17, schedule_anchor_day = current_date - 17,
        tracking_started_day = current_date - 17 WHERE family_id = ${id} AND title = 'claude-windows'`;
      // Edited while a turn was open: that turn stays open until the new schedule begins.
      await tx`UPDATE public.todos SET carry_day = current_date - 1, schedule_start_day = current_date + 3, schedule_anchor_day = current_date - 4,
        rotation_offset = 1, person_id = ${anna} WHERE family_id = ${id} AND title = 'claude-edited'`;
      await tx`INSERT INTO public.todo_occurrences (family_id, todo_id, day, person_id, status)
        SELECT ${id}, id, current_date - 1, ${anna}, 'open' FROM public.todos WHERE family_id = ${id} AND title = 'claude-edited'`;
    });
    // The missed days now, as the scheduler would at its next quarter of an hour.
    await sql`SELECT public.todo_close_days(t, public.family_today(t.family_id)) FROM public.todos t WHERE family_id = ${id}`;
    const key = `${id}/whole.jpg`;
    await putObject("family-photos", key, randomBytes(3 * PART_BYTES));
    await sql`INSERT INTO public.family_photos (family_id, storage_path, mime_type, byte_size, width, height, content_sha256)
      VALUES (${id}, ${key}, 'image/jpeg', ${3 * PART_BYTES}, 10, 10, ${createHash("sha256").update(NAME).digest("hex")})`;

    const exported = await exportBackup(req(`/api/export?family_id=${id}`, "GET", undefined, cookie));
    expect(exported.status).toBe(200);
    backup = await exported.json();
  });

  test.afterAll(async () => {
    Date.now = realNow;
    if (!sql) return;
    try {
      for (const id of made) {
        const photos = await sql`SELECT storage_path FROM public.family_photos WHERE family_id = ${id}`;
        await removeObjects("family-photos", photos.map((p) => p.storage_path as string));
        await rm(join(filesRoot()!, "family-photos", id), { recursive: true, force: true });
        await createAdminClient().rpc("delete_family", { p_family_id: id });
      }
      await sql`DELETE FROM public.devices WHERE hardware_id = ${NAME}`;
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  test("chores come back with their turn, their week and an open turn", async () => {
    const { status, json } = await restore(backup, source.cookie);
    expect(status, JSON.stringify(json)).toBe(200);
    // Dates as text, people by name: the ids are new. Whose turn each of the
    // next weeks is, as the database works it out.
    const state = (id: string) => sql`
      SELECT t.title, t.recurrence, t.rotation_offset, t.carry_day::text, t.schedule_start_day::text, t.schedule_anchor_day::text,
             t.tracking_started_day::text, (SELECT name FROM public.people WHERE id = t.person_id) AS person,
             public.todo_current_day(t, current_date)::text AS open_day,
             ARRAY(SELECT d::date::text || ' ' || coalesce((SELECT name FROM public.people WHERE id = public.todo_turn_person(t, d::date)), '-')
                     FROM generate_series(current_date, current_date + 42, INTERVAL '1 day') d
                    WHERE public.todo_is_due_day(t.recurrence, t.schedule_start_day, d::date, t.schedule_anchor_day) ORDER BY d) AS turns
        FROM public.todos t WHERE t.family_id = ${id} ORDER BY t.title`;
    const before = await state(source.id);
    expect(before.map((t) => [t.title, t.person])).toEqual([["claude-bins", "claude-cleo"], ["claude-edited", "claude-anna"], ["claude-windows", null]]);
    expect(before[0].turns.length).toBeGreaterThan(4);
    expect([...(await state(json.family_id))]).toEqual([...before]);
  });

  test("a task from a backup before turns existed, and one made in the app, start as new", async () => {
    const old = structuredClone(backup);
    for (const todo of old.data.todos) {
      for (const column of ["rotation_offset", "carry_day", "schedule_start_day", "schedule_anchor_day", "tracking_started_day"]) delete todo[column];
    }
    const { status, json } = await restore(old, source.cookie);
    expect(status, JSON.stringify(json)).toBe(200);
    const [app] = await sql`INSERT INTO public.todos (family_id, title, recurrence, rotation_person_ids, schedule_start_day, rotation_offset, carry_day)
      VALUES (${source.id}, 'claude-new', 'weekly', ${[source.anna, source.ben]}::uuid[], current_date - 30, 1, current_date - 2)
      RETURNING rotation_offset, carry_day, person_id, schedule_start_day = public.family_today(family_id) AS today`;
    expect({ ...app }).toEqual({ rotation_offset: 0, carry_day: null, person_id: source.anna, today: true });
    const restored = await sql`SELECT rotation_offset, carry_day, schedule_start_day >= current_date - 1 AS fresh FROM public.todos WHERE family_id = ${json.family_id}`;
    expect(restored.every((t) => t.rotation_offset === 0 && t.carry_day === null && t.fresh)).toBe(true);
    await sql.begin(async (tx) => {
      await tx`SELECT set_config('kinboard.hard_delete', 'on', true)`;
      await tx`DELETE FROM public.todos WHERE family_id = ${source.id} AND title = 'claude-new'`;
    });
  });

  test("the database going away in the middle leaves nothing, and the next try restores", async () => {
    test.setTimeout(180_000);
    const name = `${NAME}-cut`;
    const doc = large(name);
    const before = await fingerprint(source.id);
    const folders = await photoFolders();

    const running = restore(doc, source.cookie);
    const pid = await restoreInTheMiddle();
    await sql`SELECT pg_terminate_backend(${pid})`;
    const { status, json } = await running;
    expect(status).toBe(500);
    // Whichever is noticed first: the statement that failed, or the closed connection.
    expect(["recipes", "database"]).toContain(json.table);
    expect(await familiesNamed(name)).toEqual([]);
    expect(await sql`SELECT 1 FROM public.recipes WHERE title = 'claude-recipe-0'`).toHaveLength(0);
    // The photo placed for it is gone again (an empty folder may stay).
    for (const folder of await photoFolders()) {
      if (!folders.includes(folder)) expect(await readdir(join(filesRoot()!, "family-photos", folder))).toEqual([]);
    }
    expect(await fingerprint(source.id), "the family that was there before").toEqual(before);

    const again = await restore(doc, source.cookie);
    expect(again.status, JSON.stringify(again.json)).toBe(200);
    const [count] = await sql`SELECT count(*)::int AS n FROM public.recipes WHERE family_id = ${again.json.family_id}`;
    expect(count.n).toBe(30_000);
    expect(await fingerprint(source.id), "nor does a restore that works change it").toEqual(before);
  });

  test("the server killed in the middle leaves no family behind", async () => {
    test.setTimeout(180_000);
    const name = `${NAME}-killed`;
    const dir = await mkdtemp(join(tmpdir(), "restore-whole-"));
    try {
      const file = join(dir, "backup.json");
      await writeFile(file, JSON.stringify(large(name)));
      const before = await fingerprint(source.id);
      const child = spawn(
        process.execPath,
        [join(process.cwd(), "node_modules/@playwright/test/cli.js"), "test", "e2e/restore-whole-live.spec.ts", "--project=unit", "--workers=1", "--reporter=line", `--output=${join(dir, "out")}`],
        { env: { ...process.env, RESTORE_CHILD_DOCUMENT: file, FILES_DIR: join(dir, "files") }, detached: true, stdio: "ignore" },
      );
      const exited = new Promise<NodeJS.Signals | null>((resolve) => child.once("exit", (_code, signal) => resolve(signal)));
      try {
        await restoreInTheMiddle();
      } finally {
        process.kill(-child.pid!, "SIGKILL");
      }
      expect(await exited).toBe("SIGKILL");
      // The database notices when the statement it is running ends.
      await expect
        .poll(async () => (await sql`SELECT 1 FROM pg_stat_activity WHERE application_name = 'tiedenwerk-restore'`).length, { timeout: 60_000 })
        .toBe(0);
      made.push(...(await familiesNamed(name)));
      expect(await familiesNamed(name)).toEqual([]);
      expect(await sql`SELECT 1 FROM public.people WHERE name = 'claude-anna' AND NOT EXISTS (SELECT 1 FROM public.families f WHERE f.id = family_id)`).toHaveLength(0);
      expect(await fingerprint(source.id)).toEqual(before);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("on a server for one family, a restore gives way to a family made meanwhile", async () => {
    const id = crypto.randomUUID();
    const allowed = process.env.TIEDENWERK_ALLOW_NEW_FAMILIES;
    delete process.env.TIEDENWERK_ALLOW_NEW_FAMILIES;
    try {
      await expect(writeRestoredFamily({ id, name: `${NAME}-second`, setupCompleted: true }, [])).rejects.toBeInstanceOf(FamilyAppearedError);
    } finally {
      process.env.TIEDENWERK_ALLOW_NEW_FAMILIES = allowed;
    }
    expect(await familiesNamed(`${NAME}-second`)).toEqual([]);
  });

  test("a backup says which version made it; a newer one is refused, an older or silent one restores", async () => {
    const [{ name: schema }] = await sql`SELECT max(name) AS name FROM tiedenwerk.schema_migrations`;
    expect(backup.schema).toBe(schema);
    expect(typeof backup.app_version).toBe("string");

    const newer = { ...backup, family: { ...backup.family, name: `${NAME}-newer` }, app_version: "9.9.0", schema: "999_from_tomorrow.sql" };
    const refused = await restore(newer, source.cookie);
    expect(refused.status).toBe(409);
    expect(refused.json).toMatchObject({ error: "backup_newer", version: "9.9.0" });
    expect(refused.json.message).toContain("Update this server first");
    expect(await familiesNamed(`${NAME}-newer`)).toEqual([]);

    // The .zip the same, also when it holds a kind of file this version does not know.
    const zip: Uint8Array[] = [];
    const entry = (name: string, text: string) => {
      const bytes = Buffer.from(text);
      return { name, size: bytes.length, crc: async () => crc32(bytes) >>> 0, body: async function* () { yield bytes; } };
    };
    for await (const chunk of zipChunks([entry("files/from-tomorrow/a.bin", "abc"), entry("tiedenwerk-backup.json", JSON.stringify(newer))])) zip.push(chunk);
    aMinuteLater();
    const zipped = await importArchive(req("/api/import/archive", "POST", new Uint8Array(Buffer.concat(zip)), source.cookie));
    expect(await zipped.json()).toMatchObject({ error: "backup_newer", version: "9.9.0" });
    expect(zipped.status).toBe(409);
    expect(await familiesNamed(`${NAME}-newer`)).toEqual([]);

    const { schema: _s, app_version: _v, ...silent } = backup;
    for (const doc of [{ ...backup, schema: "001_long_ago.sql" }, silent, { ...silent, format: "kinboard-export", version: 1, storage: undefined }]) {
      const { status, json } = await restore(doc, source.cookie);
      expect(status, JSON.stringify(json)).toBe(200);
      expect(json.notices).toEqual([]);
    }
  });

  test("a part of the backup this version does not know is named, not dropped in silence", async () => {
    const doc = structuredClone(backup);
    doc.data.chore_medals = [{ id: "a" }, { id: "b" }];
    doc.data.nothing_in_it = [];
    const { status, json } = await restore(doc, source.cookie);
    expect(status, JSON.stringify(json)).toBe(200);
    expect(json.notices).toEqual([{ kind: "unknown", count: 2 }]);
    expect(json.warnings).toEqual([expect.stringContaining("chore_medals: skipped 2 row(s)")]);
  });

  test("a family that finished its setup is not sent through it again, one in the middle of it is", async () => {
    const { setup_completed: _, ...silent } = backup.family;
    for (const [family, done] of [[{ ...silent, setup_completed: true }, true], [{ ...silent, setup_completed: false }, false], [silent, true]] as const) {
      const { status, json } = await restore({ ...backup, family }, source.cookie);
      expect(status, JSON.stringify(json)).toBe(200);
      const [row] = await sql`SELECT setup_completed FROM public.families WHERE id = ${json.family_id}`;
      expect(row.setup_completed, JSON.stringify(family.setup_completed)).toBe(done);
    }
    await sql`UPDATE public.families SET setup_completed = true WHERE id = ${source.id}`;
    const again = await exportBackup(req(`/api/export?family_id=${source.id}`, "GET", undefined, source.cookie));
    expect((await again.json()).family.setup_completed).toBe(true);
  });

  test("a picture kept from the web is in the .zip as a file, and falls back to its address when the file is gone", async () => {
    const web = (n: string) => `https://pictures.claude.invalid/${n}.jpg`;
    const kept = [
      { bucket: "recipe-images", key: `${source.id}/claude-soup.webp`, from: web("soup") },
      { bucket: "device-images", key: `${source.id}/claude-lamp.webp`, from: web("lamp") },
      { bucket: "recipe-images", key: `${source.id}/claude-gone.webp`, from: web("gone") },
    ] as const;
    const [soup, lamp, gone] = kept.map(({ bucket, key }) => `/storage/v1/object/public/${bucket}/${key}`);
    try {
      for (const { bucket, key, from } of kept.slice(0, 2)) await putObject(bucket, key, Buffer.from(from));
      for (const { bucket, key, from } of kept) {
        await sql`INSERT INTO public.kept_images (family_id, local_url, source_url) VALUES (${source.id}, ${`/storage/v1/object/public/${bucket}/${key}`}, ${from})`;
      }
      // Two rows share one copy, as the same picture on two recipes does.
      await sql`INSERT INTO public.recipes (family_id, title, image_url) VALUES
        (${source.id}, 'claude-soup', ${soup}), (${source.id}, 'claude-soup-again', ${soup}), (${source.id}, 'claude-gone', ${gone})`;
      await sql`INSERT INTO public.catalogue_items (family_id, kind, entity_id, name, image_url) VALUES (${source.id}, 'ha_entity', 'light.claude', 'claude-lamp', ${lamp})`;

      // The .json holds no files: addresses only, as before.
      const json = await (await exportBackup(req(`/api/export?family_id=${source.id}`, "GET", undefined, source.cookie))).json();
      expect(json.data.recipes.map((r: any) => r.image_url).sort()).toEqual([web("gone"), web("soup"), web("soup")]);
      expect(json.data.catalogue_items.map((r: any) => r.image_url)).toEqual([web("lamp")]);
      expect(json.storage.objects.filter((o: any) => o.bucket !== "family-photos")).toEqual([]);

      const archive = await exportArchive(req(`/api/export/archive?family_id=${source.id}`, "GET", undefined, source.cookie));
      const bytes = new Uint8Array(await archive.arrayBuffer());
      aMinuteLater();
      const res = await importArchive(req("/api/import/archive", "POST", bytes, source.cookie));
      const restored = await res.json();
      if (restored.family_id) made.push(restored.family_id);
      expect(res.status, JSON.stringify(restored)).toBe(200);
      expect(restored.notices).toEqual([]);

      const id = restored.family_id as string;
      const pictures = Object.fromEntries((await sql`SELECT title AS name, image_url FROM public.recipes WHERE family_id = ${id}
        UNION ALL SELECT name, image_url FROM public.catalogue_items WHERE family_id = ${id}`).map((r) => [r.name, r.image_url]));
      const here = (url: string) => url.replace(source.id, id);
      expect(pictures).toEqual({ "claude-soup": here(soup), "claude-soup-again": here(soup), "claude-lamp": here(lamp), "claude-gone": web("gone") });
      expect(await readFile(join(filesRoot()!, "recipe-images", id, "claude-soup.webp"), "utf8")).toBe(web("soup"));
      expect(await readFile(join(filesRoot()!, "device-images", id, "claude-lamp.webp"), "utf8")).toBe(web("lamp"));
      // Known as kept here too: the next .json has the addresses again.
      const sources = await sql`SELECT local_url, source_url FROM public.kept_images WHERE family_id = ${id} ORDER BY source_url`;
      expect(sources.map((r) => [r.local_url, r.source_url])).toEqual([[here(lamp), web("lamp")], [here(soup), web("soup")]]);
    } finally {
      for (const { bucket } of kept) for (const id of made) await rm(join(filesRoot()!, bucket, id), { recursive: true, force: true });
      await sql.begin(async (tx) => {
        await tx`SELECT set_config('kinboard.hard_delete', 'on', true)`;
        await tx`DELETE FROM public.recipes WHERE family_id = ${source.id}`;
        await tx`DELETE FROM public.catalogue_items WHERE family_id = ${source.id}`;
        await tx`DELETE FROM public.kept_images WHERE family_id = ${source.id}`;
      });
    }
  });

  test("an archive sent in parts restores, a part sent twice and the last one again included", async () => {
    const archive = await exportArchive(req(`/api/export/archive?family_id=${source.id}`, "GET", undefined, source.cookie));
    const bytes = Buffer.from(await archive.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(3 * PART_BYTES);
    const id = randomBytes(16).toString("hex");
    const send = async (offset: number, upload = id, body: Buffer = bytes) => {
      const res = await importPart(
        req(`/api/import/archive/parts?upload=${upload}&offset=${offset}&size=${body.length}`, "POST", new Uint8Array(body.subarray(offset, offset + PART_BYTES)), source.cookie),
      );
      return { status: res.status, finished: res.headers.get("X-Restore-Finished"), json: await res.json() };
    };
    aMinuteLater();
    expect(await send(0)).toEqual({ status: 200, finished: null, json: { received: PART_BYTES } });
    expect(await send(0)).toEqual({ status: 200, finished: null, json: { received: PART_BYTES } });
    expect(await send(2 * PART_BYTES)).toMatchObject({ status: 409, json: { received: PART_BYTES } });
    expect((await send(PART_BYTES)).json).toEqual({ received: 2 * PART_BYTES });
    expect((await send(2 * PART_BYTES)).json).toEqual({ received: 3 * PART_BYTES });
    const last = await send(3 * PART_BYTES);
    if (last.json.family_id) made.push(last.json.family_id);
    expect(last.status, JSON.stringify(last.json)).toBe(200);
    expect(last.finished).toBe("1");
    expect(last.json).toMatchObject({ files_restored: 1, warnings: [] });
    expect((await send(3 * PART_BYTES)).json, "the last part again: the same family, not a second one").toEqual(last.json);
    const [photo] = await sql`SELECT storage_path FROM public.family_photos WHERE family_id = ${last.json.family_id}`;
    const sha = async (key: string) => createHash("sha256").update(await readFile(join(filesRoot()!, "family-photos", key))).digest("hex");
    expect(await sha(photo.storage_path)).toBe(await sha(`${source.id}/whole.jpg`));

    // Someone else's upload cannot be joined, and a file that is no backup is refused as soon as it is read.
    expect((await send(PART_BYTES, randomBytes(16).toString("hex"))).status).toBe(410);
    aMinuteLater();
    const junk = randomBytes(3 * PART_BYTES);
    const junkId = randomBytes(16).toString("hex");
    await send(0, junkId, junk);
    expect(await send(PART_BYTES, junkId, junk)).toMatchObject({ status: 400, finished: "1", json: { error: expect.stringContaining("not a Tiedenwerk backup archive") } });
  });
}
