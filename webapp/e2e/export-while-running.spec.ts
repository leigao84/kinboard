import { test, expect } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * `tiedenwerk export` and the scheduled backup while the server goes on
 * working (#905): the uploads were hashed first and linked into the archive
 * afterwards, so a photo added in between, or the file sweep's state file,
 * which is replaced every quarter of an hour, made the archive differ from
 * its own list. The scheduled backup then failed, and an export by hand was
 * refused only when it was imported.
 *
 * The real modules in a process of their own, with a stand-in for psql. A
 * preload changes the uploads at the moment the first photo is opened to be
 * hashed.
 */

const IMAGE = join(__dirname, "..", "image");
interface Engine {
  runBackup(o: { dir: string; exportTo: (out: string) => Promise<void>; log?: (s: string) => void }): Promise<{ ok: boolean; file?: string; error?: string }>;
}
const engine = import("../image/tiedenwerk-scheduled-backup.mjs") as unknown as Promise<Engine>;

const CATALOG = JSON.stringify({
  tables: [{ schema: "public", table: "families", columns: ["id"], types: ["uuid"] }],
  sequences: [],
  migrations: [{ name: "001_base.sql", checksum: "a" }],
  server: "15.14",
  families: 1,
  devices: 1,
});

function setUp() {
  const root = mkdtempSync(join(tmpdir(), "export-running-"));
  const app = join(root, "app");
  cpSync(IMAGE, app, { recursive: true });
  writeFileSync(join(app, "package.json"), '{"version":"1.52.0","type":"module"}');
  const files = join(root, "storage", "files");
  const photos = join(files, "family-photos", "fam");
  mkdirSync(photos, { recursive: true });
  writeFileSync(join(photos, "a.jpg"), "a");
  writeFileSync(join(photos, "b.jpg"), "b");
  writeFileSync(join(files, ".file-sweep-state.json"), '{"last_run":"1"}');
  mkdirSync(join(files, ".restore", "x"), { recursive: true });
  writeFileSync(join(files, ".restore", "x", "0"), "half an upload");

  const bin = join(root, "bin");
  mkdirSync(bin);
  const tool = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  tool("psql", `in="$(cat)"
case "$in" in
  *json_build_object*) echo '${CATALOG}' ;;
  *) out="$(printf '%s\\n' "$in" | sed -n "s/.* TO '\\(.*\\)'$/\\1/p")"; echo id-1 > "$out"; echo "public.families 1 ${"0".repeat(32)}" ;;
esac`);
  const preload = join(root, "preload.mjs");
  writeFileSync(preload, `
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const open = fs.openSync;
let done = false;
fs.openSync = (path, ...rest) => {
  if (!done && String(path).includes("/family-photos/")) {
    done = true;
    fs.writeFileSync(${JSON.stringify(join(files, "new.json"))}, '{"last_run":"2"}');
    fs.renameSync(${JSON.stringify(join(files, "new.json"))}, ${JSON.stringify(join(files, ".file-sweep-state.json"))});
    fs.writeFileSync(${JSON.stringify(join(photos, "new.jpg"))}, "new");
  }
  return open(path, ...rest);
};
syncBuiltinESMExports();
`);
  const exportTo = async (out: string) => {
    const r = spawnSync(
      process.execPath,
      ["--import", preload, "--input-type=module", "-e", `const m = await import(${JSON.stringify(join(app, "tiedenwerk-transfer.mjs"))}); m.exportArchive({ out: process.argv[1] });`, out],
      { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FILES_DIR: files, POSTGRES_PASSWORD: "x", TIEDENWERK_SECRETS_DIR: join(root, "secrets") } },
    );
    if (r.status !== 0) throw new Error(r.stderr);
  };
  return { root, files, photos, tool, exportTo, dir: join(root, "backups") };
}

const uploads = (archive: string) =>
  spawnSync("tar", ["-tzf", archive], { encoding: "utf8" }).stdout.split("\n").filter((l) => l.startsWith("files/") && !l.endsWith("/")).sort();

test("a photo added and the sweep's state replaced while the uploads are hashed: the backup verifies", async () => {
  const s = setUp();
  try {
    const r = await (await engine).runBackup({ dir: s.dir, exportTo: s.exportTo, log: () => {} });
    expect(existsSync(join(s.photos, "new.jpg")), "the uploads did change meanwhile").toBe(true);
    expect(r.error).toBeUndefined();
    expect(r.ok).toBe(true);
    // The uploads as they were, and none of the server's own notes and work folders.
    expect(uploads(join(s.dir, r.file!))).toEqual(["files/family-photos/fam/a.jpg", "files/family-photos/fam/b.jpg"]);
    expect(readdirSync(join(s.root, "storage")), "the stage is gone").toEqual(["files"]);
  } finally {
    rmSync(s.root, { recursive: true, force: true });
  }
});

test("a try at linking that failed half-way leaves nothing in the archive, whether links or copies follow", async () => {
  for (const failures of [1, 2]) {
    const s = setUp();
    try {
      const cp = spawnSync("sh", ["-c", "command -v cp"], { encoding: "utf8" }).stdout.trim();
      // As when a file goes away between cp's listing and its link.
      s.tool("cp", `n=$(($(cat "${s.root}/cps" 2>/dev/null || echo 0) + 1)); echo $n > "${s.root}/cps"; ${cp} "$@"; [ $n -gt ${failures} ]`);
      const r = await (await engine).runBackup({ dir: s.dir, exportTo: s.exportTo, log: () => {} });
      expect(r.error).toBeUndefined();
      expect(uploads(join(s.dir, r.file!))).toEqual(["files/family-photos/fam/a.jpg", "files/family-photos/fam/b.jpg"]);
    } finally {
      rmSync(s.root, { recursive: true, force: true });
    }
  }
});

test("no uploads at all: the archive has no files folder", async () => {
  const s = setUp();
  try {
    rmSync(join(s.files, "family-photos"), { recursive: true });
    const r = await (await engine).runBackup({ dir: s.dir, exportTo: s.exportTo, log: () => {} });
    expect(r.error).toBeUndefined();
    expect(uploads(join(s.dir, r.file!))).toEqual([]);
  } finally {
    rmSync(s.root, { recursive: true, force: true });
  }
});

test("only the uploads folder belongs to the server's user (a one-file install): staged inside it, and none of that in the archive", async () => {
  test.skip(process.getuid?.() === 0, "root can write anywhere");
  const s = setUp();
  const storage = join(s.root, "storage");
  try {
    // The scheduled backup's own state is no upload either.
    mkdirSync(join(s.files, ".scheduled-backup", "config"), { recursive: true });
    writeFileSync(join(s.files, ".scheduled-backup", "config", "scheduled-backup.json"), "{}");
    chmodSync(storage, 0o555);
    const r = await (await engine).runBackup({ dir: s.dir, exportTo: s.exportTo, log: () => {} });
    expect(r.error).toBeUndefined();
    expect(uploads(join(s.dir, r.file!))).toEqual(["files/family-photos/fam/a.jpg", "files/family-photos/fam/b.jpg"]);
    expect(readdirSync(s.files).filter((n) => n.includes("export")), "the stage is gone").toEqual([]);
  } finally {
    chmodSync(storage, 0o755);
    rmSync(s.root, { recursive: true, force: true });
  }
});
