import { constants as fsc, readFileSync } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  parseState,
  type BackupState,
  EMPTY_STATE,
} from "./schedule";
import { parseComposeRevision } from "@/lib/compose-revision";
import { envOf } from "@/lib/env";

/**
 * Where the scheduled backups go, the state the scheduler keeps, and the
 * backups already there. Server only.
 *
 * In two kinds of install:
 *   - the all-in-one image (TIEDENWERK_AIO=1 and TIEDENWERK_DATA, both set by
 *     its Dockerfile, under their KINBOARD_ names too until 2.0);
 *   - a one-file install (compose.yml says so with
 *     TIEDENWERK_COMPOSE_REVISION). Its webapp gets the config volume
 *     read-only, so the state is kept in a work folder beside the uploads
 *     (`<FILES_DIR>/.scheduled-backup`), which an export leaves out. It backs
 *     up only into a folder of its own: with a compose.yml from before that
 *     mount there is none, and Settings says that nothing is backed up. The
 *     uploads' volume is no substitute, because the updater archives that
 *     volume whole, backups included.
 * A git install keeps its scripts.
 *
 * The folder, in this order:
 *   1. TIEDENWERK_BACKUP_PATH (or KINBOARD_BACKUP_PATH, its name before the
 *      rename, until 2.0), when set: an absolute path in the container;
 *   2. /backups, when something is mounted there (Unraid's template offers
 *      the field: a share on another disk, mapped to /backups; compose.yml
 *      mounts a volume, or TIEDENWERK_SCHEDULED_BACKUP_DIR);
 *   3. /data/backups/scheduled, in the all-in-one image.
 * The first two put the backups where a failing disk under /data does not
 * take them along; the third is better than nothing and Settings says so.
 */

/**
 * A finished scheduled backup: `tiedenwerk-backup-<stamp>[-<version>].tar.gz`,
 * or `kinboard-backup-…` for one written before the rename (listed, offered
 * for download and restored the same way, until 2.0). The same pattern as
 * image/tiedenwerk-scheduled-backup.mjs's BACKUP_NAME.
 */
export const BACKUP_NAME = /^(?:tiedenwerk|kinboard)-backup-(\d{8}T\d{6}Z)(?:-([0-9A-Za-z][0-9A-Za-z.+-]{0,63}))?\.tar\.gz$/;
export const MOUNT_TARGET = "/backups";
export const STATE_FILE = join("config", "scheduled-backup.json");
export const SETTINGS_KEY = "scheduled_backup";

/** Reads TIEDENWERK_AIO, TIEDENWERK_DATA and TIEDENWERK_BACKUP_PATH (each also under its KINBOARD_ name). */
export type AioBackupEnv = Record<string, string | undefined>;

/** The uploads folder of a one-file install, else null. */
function oneFileUploads(env: AioBackupEnv): string | null {
  if (envOf(env, "TIEDENWERK_AIO") === "1") return null;
  if (parseComposeRevision(envOf(env, "TIEDENWERK_COMPOSE_REVISION")) === null) return null;
  const files = (env.FILES_DIR ?? "").trim().replace(/\/+$/, "");
  return files.startsWith("/") ? files : null;
}

/**
 * The folder the state is kept under: the data folder of the all-in-one
 * image, a work folder in a one-file install's uploads, null anywhere else.
 */
export function backupDataDir(env: AioBackupEnv = process.env): string | null {
  const files = oneFileUploads(env);
  if (files) return join(files, ".scheduled-backup");
  if (envOf(env, "TIEDENWERK_AIO") !== "1") return null;
  const d = envOf(env, "TIEDENWERK_DATA");
  return d && d.startsWith("/") ? d : null;
}

/** Whether a path is a mount point, from /proc/self/mountinfo (field 5 is the mount point, octal-escaped). */
export function isMountPoint(path: string, mountinfo?: string): boolean {
  let text = mountinfo;
  if (text === undefined) {
    try {
      text = readFileSync("/proc/self/mountinfo", "utf8");
    } catch {
      return false;
    }
  }
  const unescape = (s: string) => s.replace(/\\([0-7]{3})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8)));
  return text.split("\n").some((line) => unescape(line.split(" ")[4] ?? "") === path);
}

export interface BackupLocation {
  dir: string;
  /** "env": TIEDENWERK_BACKUP_PATH; "mount": a folder mapped to /backups; "data": inside the data folder. */
  source: "env" | "mount" | "data";
  /** Why this folder is refused (backups then fail and say so), or absent. */
  problem?: string;
}

/** Where the backups go; null when there is no place for them (a one-file install without a backup folder, a git install). */
export function resolveBackupDir(env: AioBackupEnv = process.env, mounted: (p: string) => boolean = (p) => isMountPoint(p)): BackupLocation | null {
  const data = backupDataDir(env);
  if (!data) return null;
  const uploads = oneFileUploads(env);
  const p = (envOf(env, "TIEDENWERK_BACKUP_PATH") ?? "").trim();
  // The name the household set, for the messages below.
  const name = env.TIEDENWERK_BACKUP_PATH?.trim() ? "TIEDENWERK_BACKUP_PATH" : "KINBOARD_BACKUP_PATH";
  if (p !== "") {
    const dir = p.replace(/\/+$/, "") || "/";
    const inside = (a: string, b: string) => a === b || a.startsWith(`${b}/`);
    // Inside /data, only under /data/backups: in the files folder each backup
    // would be archived into the next, in the database folder worse.
    if (!dir.startsWith("/")) return { dir, source: "env", problem: `${name}=${p} is not an absolute path` };
    if (uploads) {
      const volume = dirname(uploads);
      return inside(dir, volume) ? { dir, source: "env", problem: `${name}=${p} is inside ${volume}, where the uploaded files are; backups there would back themselves up` } : { dir, source: "env" };
    }
    if (inside(dir, data) && !inside(dir, join(data, "backups"))) {
      return { dir, source: "env", problem: `${name}=${p} is inside ${data} but not under ${join(data, "backups")}; backups there would back themselves up` };
    }
    return { dir, source: "env" };
  }
  if (mounted(MOUNT_TARGET)) return { dir: MOUNT_TARGET, source: "mount" };
  if (uploads) return null;
  return { dir: join(data, "backups", "scheduled"), source: "data" };
}

/** Whether the backup folder is on the same disk (device) as the data folder; null when it can't be told yet. */
export async function sameDiskAsData(dir: string, data: string): Promise<boolean | null> {
  try {
    // A one-file install's state folder is made with the first state: its uploads are on the same disk.
    const [a, b] = await Promise.all([stat(dir), stat(data).catch(() => stat(dirname(data)))]);
    return a.dev === b.dev;
  } catch {
    return null;
  }
}

export interface BackupFile {
  name: string;
  bytes: number;
  /** The version in the name: the image tag a restore starts. */
  version: string | null;
  /** When it was taken (from the name's stamp, UTC). */
  takenAt: string;
}

/** The finished backups in a folder, newest first. Not a folder (yet): none. */
export async function listBackupFiles(dir: string): Promise<BackupFile[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const out: BackupFile[] = [];
  for (const name of names) {
    const m = BACKUP_NAME.exec(name);
    if (!m) continue;
    try {
      const st = await lstat(join(dir, name));
      if (!st.isFile()) continue;
      const s = m[1];
      out.push({
        name,
        bytes: st.size,
        version: m[2] ?? null,
        takenAt: `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`,
      });
    } catch {
      /* removed meanwhile */
    }
  }
  // Newest first by the stamp in the name, whatever its prefix (by the
  // letters alone every tiedenwerk- name would sort after every kinboard- one).
  return out.sort((a, b) => (a.takenAt !== b.takenAt ? (a.takenAt < b.takenAt ? 1 : -1) : a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
}

/* --------------------------------------------------------------- state */

export async function readState(data: string): Promise<BackupState> {
  try {
    return parseState(JSON.parse(await readFile(join(data, STATE_FILE), "utf8")));
  } catch {
    return { ...EMPTY_STATE };
  }
}

/** Written through a new temporary file (0600, never through a link) and a rename. */
export async function writeState(data: string, state: BackupState): Promise<void> {
  const file = join(data, STATE_FILE);
  await mkdir(join(data, "config"), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  const fh = await open(tmp, fsc.O_WRONLY | fsc.O_CREAT | fsc.O_EXCL | fsc.O_NOFOLLOW, 0o600);
  try {
    await fh.writeFile(`${JSON.stringify(state, null, 1)}\n`);
    await fh.sync();
  } finally {
    await fh.close();
  }
  try {
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}
