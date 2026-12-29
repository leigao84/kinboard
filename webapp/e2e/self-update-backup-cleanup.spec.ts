import { test, expect } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Rig, type Service } from "./helpers/self-update-stub";
import { backupFailureWithoutDetails, parseBackupFailure } from "../src/lib/update-status";

/**
 * A pre-upgrade backup that fails must not fill the disk (#905).
 *
 * It wrote the uploaded files' archive under its final name, removed nothing
 * when a step failed, never looked at the free space and was tried again at
 * the next tick: every 30 minutes one more copy of the photo folder, by
 * default on the database's own disk, and nothing about it in Settings.
 *
 * The whole update script on the stub harness, as the updater of a one-file
 * install. Its `docker run`s are carried out for real by a small stand-in:
 * the shell code runs on this machine with the container's paths swapped for
 * folders of the rig, so what is left in the backup folder is what the script
 * really leaves. `tar` can be made to fail part-way, `df` to report a size.
 */

const KB = "ghcr.io/svenger87/tiedenwerk";
const NEXT = `${KB}:next`;
const PG = "supabase/postgres:15.14.1.159";
const D1 = `sha256:${"1".repeat(64)}`;
const D2 = `sha256:${"2".repeat(64)}`;
const STACK: Record<string, Service> = { init: { ref: NEXT }, db: { ref: PG }, "db-init": { ref: NEXT }, webapp: { ref: NEXT } };

const RUN_HOOK = String.raw`#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const { mkdirSync } = require("node:fs");
const { dirname, join } = require("node:path");
const args = process.argv.slice(3);
const mounts = [];
let i = 0;
for (; i < args.length && args[i].startsWith("-"); i++) {
  if (args[i] === "-v") {
    const [from, to] = args[++i].split(":");
    const dir = from.startsWith("/") ? from : join(process.env.STUB, "volumes", from);
    mkdirSync(dir, { recursive: true });
    mounts.push([to, dir]);
    // tar enters /data, the parent of the mounted storage folder.
    if (to === "/data/storage") mounts.push(["/data", dirname(dir)]);
  } else if (["--user", "--entrypoint", "--tmpfs", "--network"].includes(args[i])) i++;
}
const cmd = args.slice(i + 1);
if (cmd[0] === "sh") cmd.shift();
const swap = (s) => mounts.reduce((t, [to, dir]) => t.replace(new RegExp("(?<![\\w./])" + to + "(?![\\w-])", "g"), dir), s);
const r = spawnSync("sh", cmd.map(swap), {
  stdio: "inherit",
  env: { ...process.env, PATH: join(process.env.STUB, "tools") + ":" + process.env.PATH },
});
process.exit(r.status ?? 1);
`;

const FREE_KB = 50 * 1024 * 1024;

/** A one-file stack whose registry has a newer image, with real uploads and one backup from before. */
function rig() {
  const r = new Rig({
    updater: true,
    stack: STACK,
    containers: Object.fromEntries(Object.entries(STACK).map(([svc, s]) => [svc, { ref: s.ref, id: s.ref === NEXT ? "sha256:web1" : "sha256:db" }])),
    images: { [NEXT]: "sha256:web1", [PG]: "sha256:db" },
    registry: { [NEXT]: "sha256:web2" },
  });
  r.setDigests("sha256:web1", [`${KB}@${D1}`]);
  r.setDigests("sha256:web2", [`${KB}@${D2}`]);
  for (const id of ["sha256:web1", "sha256:web2"]) r.setImageRevision(id, "1");
  r.setFileRevision("1");
  r.setRemote(NEXT, D2);

  const storage = join(r.dir, "data", "storage");
  const backups = join(r.dir, "data", "backups");
  mkdirSync(join(storage, "files", "family-photos"), { recursive: true });
  for (const n of ["a", "b", "c"]) writeFileSync(join(storage, "files", "family-photos", `${n}.jpg`), n.repeat(5000));
  r.setMount("webapp", "/var/lib/storage", storage);
  mkdirSync(backups, { recursive: true });
  const before = ["my-own.tar.gz", "pre-upgrade-20261101-030000-storage.tar.gz", "pre-upgrade-20261101-030000.sql.gz"];
  for (const n of before) writeFileSync(join(backups, n), "from before");

  const tools = join(r.stub, "tools");
  mkdirSync(tools);
  const tool = (name: string, body: string) => {
    writeFileSync(join(tools, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(tools, name), 0o755);
  };
  const realTar = spawnSync("sh", ["-c", "command -v tar"], { encoding: "utf8" }).stdout.trim();
  // Part of the archive written, then "No space left on device".
  tool("tar", `if [ -f "$STUB/tar-fails" ]; then case "$*" in *storage.tar.gz*-C*) shift; echo half > "$1"; exit 2 ;; esac; fi; exec ${realTar} "$@"`);
  tool("df", `echo "Filesystem 1024-blocks Used Available Capacity Mounted on"; echo "nas:/my share 999999999 1 $(cat "$STUB/free-kb") 1% /out"`);
  writeFileSync(join(r.stub, "free-kb"), String(FREE_KB));
  writeFileSync(join(r.stub, "run-hook"), RUN_HOOK);
  chmodSync(join(r.stub, "run-hook"), 0o755);

  expect(r.run(["--tick"]).log).toContain("baseline recorded");
  return {
    r,
    before,
    list: () => readdirSync(backups).sort(),
    backups,
    tarFails: (on: boolean) => (on ? writeFileSync(join(r.stub, "tar-fails"), "") : rmSync(join(r.stub, "tar-fails"), { force: true })),
    free: (kb: number) => writeFileSync(join(r.stub, "free-kb"), String(kb)),
    waitOver: () => writeFileSync(r.statePath, readFileSync(r.statePath, "utf8").replace(/^backoff_until \d+$/m, "backoff_until 1")),
  };
}

test("a backup whose files archive fails leaves nothing of its own and touches nothing else, however often it is tried", () => {
  const t = rig();
  try {
    t.tarFails(true);
    for (let n = 1; n <= 3; n++) {
      const res = t.r.run(["--tick"]);
      expect(res.status).toBe(1);
      expect(res.log).toContain("ABORTED: no verified backup");
      expect(res.recreated).toEqual([]);
      expect(t.list(), `after attempt ${n}`).toEqual(t.before);
      expect(readFileSync(join(t.backups, "my-own.tar.gz"), "utf8")).toBe("from before");
      t.waitOver();
    }
  } finally {
    t.r.cleanup();
  }
});

test("each failure in a row waits longer, Settings hears of it, and the backup that works ends both", () => {
  const t = rig();
  try {
    t.tarFails(true);
    const first = t.r.run(["--tick"]);
    expect(first.log).toContain("Next try in 30 minutes (failure 1 in a row)");
    expect(first.recordKey).toBe("update_backup");
    const shown = parseBackupFailure(first.record);
    expect(shown).toMatchObject({ kind: "failed", retries: true, dir: t.backups });
    expect(shown!.logFile).not.toBe("");

    const waiting = t.r.run(["--tick"]);
    expect(waiting.log).toContain("tick: backing off after 1 failed tick(s)");
    expect(waiting.calls.some((c) => c.includes("pg_dumpall")), "no dump inside the wait").toBe(false);

    t.waitOver();
    expect(t.r.run(["--tick"]).log).toContain("Next try in 60 minutes (failure 2 in a row)");

    t.waitOver();
    t.tarFails(false);
    const good = t.r.run(["--tick"]);
    expect(good.status, good.log).toBe(0);
    expect(good.recreated).toContain("webapp");
    expect(good.calls.some((c) => c.includes("DELETE") && c.includes("update_backup"))).toBe(true);
    expect(good.state).not.toMatch(/^(backup_failures|backup_notice|backoff_until) /m);

    // The set as before: the same names, readable by their owner only, whole.
    const made = t.list().filter((n) => !t.before.includes(n));
    expect(made.map((n) => n.replace(/\d{8}-\d{6}/, "STAMP"))).toEqual([
      "pre-upgrade-STAMP-config.tar.gz",
      "pre-upgrade-STAMP-storage.tar.gz",
      "pre-upgrade-STAMP.sql.gz",
    ]);
    for (const n of made) expect(statSync(join(t.backups, n)).mode & 0o777, n).toBe(0o600);
    const files = spawnSync("tar", ["-tzf", join(t.backups, made[1])], { encoding: "utf8" }).stdout;
    expect(files).toContain("storage/files/family-photos/c.jpg");
    expect(spawnSync("gzip", ["-dc", join(t.backups, made[2])], { encoding: "utf8" }).stdout).toContain("CREATE TABLE public.families (");
  } finally {
    t.r.cleanup();
  }
});

test("a dump that does not read back whole is no backup, damaged or merely short", () => {
  // What a share that keeps less than it was given leaves: half the bytes, or
  // (gzip cut off cleanly) a valid archive of the first lines.
  for (const [what, keeps] of [["half the bytes", "head -c 200"], ["the first lines", "gzip -dc | head -n 5 | gzip -c"]]) {
    const t = rig();
    try {
      const cat = spawnSync("sh", ["-c", "command -v cat"], { encoding: "utf8" }).stdout.trim();
      writeFileSync(join(t.r.stub, "tools", "cat"), `#!/bin/sh\n[ $# -eq 0 ] || exec ${cat} "$@"\n${keeps}\n`);
      chmodSync(join(t.r.stub, "tools", "cat"), 0o755);
      const res = t.r.run(["--tick"]);
      expect(res.status, what).toBe(1);
      expect(res.log, what).toContain("did not read back whole");
      expect(res.log).toContain("ABORTED: no verified backup");
      expect(res.recreated).toEqual([]);
      expect(t.list(), what).toEqual(t.before);
    } finally {
      t.r.cleanup();
    }
  }
});

test("without room for the uploads nothing is written, and the record says how much is needed", () => {
  const t = rig();
  try {
    t.free(100 * 1024);
    const res = t.r.run(["--tick"]);
    expect(res.status).toBe(1);
    expect(res.log).toContain("no room for the backup");
    expect(res.runs, "no archive was begun").not.toContain("-czf");
    expect(t.list()).toEqual(t.before);
    const shown = parseBackupFailure(res.record)!;
    expect(shown).toMatchObject({ kind: "space", freeMb: 100, retries: true });
    expect(shown.needMb).toBeGreaterThan(256);
    expect(shown.needMb).toBeLessThan(300);

    // An answer that is no number is no reason to hold an update back.
    t.waitOver();
    writeFileSync(join(t.r.stub, "free-kb"), "-");
    const unknown = t.r.run(["--tick"]);
    expect(unknown.log).toContain("could not measure the free space");
    expect(unknown.recreated).toContain("webapp");
  } finally {
    t.r.cleanup();
  }
});

test("what a killed run left half-written is removed before the room is measured", () => {
  const t = rig();
  try {
    // As large as the photo folder, hidden, and the reason there is no room.
    const left = ".pre-upgrade-20261201-030000-storage.tar.gz.partial";
    writeFileSync(join(t.backups, left), "half");
    writeFileSync(
      join(t.r.stub, "tools", "df"),
      `#!/bin/sh\n[ -e "${join(t.backups, left)}" ] && free=1024 || free=${FREE_KB}\necho "Filesystem 1024-blocks Used Available Capacity Mounted on"; echo "nas 999999999 1 $free 1% /out"\n`,
    );
    const res = t.r.run(["--tick"]);
    expect(res.status, res.log).toBe(0);
    expect(res.log).toContain(`removed ${left}, left by a run that was cut short`);
    expect(res.recreated).toContain("webapp");
    expect(t.list()).not.toContain(left);
    expect(t.list()).toEqual(expect.arrayContaining(t.before));
  } finally {
    t.r.cleanup();
  }
});

test("on a git install the notice goes once the household has updated by hand, not before", () => {
  const r = new Rig({
    stack: { db: { ref: PG }, webapp: { ref: NEXT, def: "old" } },
    // The release changes the webapp's definition too.
    pulled: { db: { ref: PG }, webapp: { ref: NEXT, def: "new" } },
    containers: { db: { ref: PG, id: "sha256:db" }, webapp: { ref: NEXT, id: "sha256:web1" } },
    images: { [NEXT]: "sha256:web1", [PG]: "sha256:db" },
    registry: { [NEXT]: "sha256:web2" },
  });
  const cleared = (res: { calls: string[] }) => res.calls.some((c) => c.includes("DELETE") && c.includes("update_backup"));
  const webapp = (id: string, created: string) => writeFileSync(join(r.stub, "containers", "webapp"), `${NEXT}|${id}|${created}\n`);
  const before = "2026-01-01T00:00:00.000000000Z";
  try {
    expect(r.run(["--tick"]).log).toContain("baseline recorded");
    r.setDump("nothing");
    const failed = r.run();
    expect(failed.status).toBe(1);
    expect(failed.recordKey).toBe("update_backup");

    const waiting = r.run(["--tick"]);
    expect(waiting.status, waiting.log).toBe(0);
    expect(cleared(waiting), "the webapp still runs the old image").toBe(false);
    webapp("sha256:web2", before);
    expect(cleared(r.run(["--tick"])), "the webapp still has the old definition").toBe(false);
    expect(readFileSync(r.statePath, "utf8")).toMatch(/^backup_notice 1$/m);

    // git pull, ./start.sh up
    webapp("sha256:web2", new Date(Date.now() + 5000).toISOString());
    const done = r.run(["--tick"]);
    expect(done.status, done.log).toBe(0);
    expect(cleared(done)).toBe(true);
    expect(done.state).not.toMatch(/^backup_/m);
    expect(done.recreated).toEqual([]);
  } finally {
    r.cleanup();
  }
});

test("the notice goes when no update is waiting any more", () => {
  const t = rig();
  try {
    t.tarFails(true);
    t.r.run(["--tick"]);
    t.waitOver();
    t.r.setRemote(NEXT, D1); // the release was withdrawn
    const res = t.r.run(["--tick"]);
    expect(res.calls.some((c) => c.includes("DELETE") && c.includes("update_backup"))).toBe(true);
    expect(res.state).not.toMatch(/^backup_/m);
    expect(existsSync(t.backups)).toBe(true);
  } finally {
    t.r.cleanup();
  }
});

test("the record is read field by field; without the settings unlocked it names no path", () => {
  for (const bad of [null, "", "{", "[]", '{"status":"updated"}']) expect(parseBackupFailure(bad), String(bad)).toBeNull();
  const odd = parseBackupFailure('{"status":"backup_failed","kind":"x","need_mb":"9","free_mb":-1,"retries":"yes","dir":"/b","log_file":"/l"}')!;
  expect(odd).toEqual({ kind: "failed", at: "", needMb: 0, freeMb: 0, retries: false, dir: "/b", logFile: "/l" });
  expect(backupFailureWithoutDetails(odd)).toMatchObject({ dir: "", logFile: "" });
});
