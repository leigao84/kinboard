import { createReadStream } from "node:fs";
import { mkdir, readdir, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { Readable } from "node:stream";
import sharp from "sharp";
import { objectFile, type StoredObject } from "@/lib/files/store";

/**
 * A family photo in the size a screen shows it.
 *
 * The library keeps the photo as it was uploaded: twelve megapixels and more,
 * which every wall screen used to download and decode for a panel that shows
 * two. The copy is made the first time a screen asks for it and kept, so
 * photos from before this, and ones that came back with a restore, have it
 * too. Nobody waits long for one: a screen that asks before it is ready gets
 * the original, and the copy the next time. It is a cache: no row names it, and it can be deleted at any time.
 *
 * `<FILES_DIR>/.screen-copies/<key>.webp`, beside the buckets, so nothing that
 * goes through those (the file sweep, a backup's list of photos) takes it for
 * an upload.
 */
const DIR = ".screen-copies";
const BUCKET = "family-photos";

/** Long edge: sharp on a 1440p panel, and on a 4K one across a kitchen. */
export const SCREEN_EDGE = 2560;

/** Whether a copy would be smaller than the photo. Unknown dimensions: the copy finds out. */
export function needsScreenCopy(width: number | null, height: number | null): boolean {
  return width === null || height === null || Math.max(width, height) > SCREEN_EDGE;
}

function copyFile(key: string, root: string): string | null {
  // The same check the original's key goes through.
  return objectFile(BUCKET, key, root) ? path.join(root, DIR, ...`${key}.webp`.split("/")) : null;
}

const exists = (file: string) => stat(file).then((s) => s.isFile(), () => false);

/** How long a screen waits for a copy before it gets the original. */
const WAIT_MS = 2_000;
/** When a photo is given up on, so that one cannot keep all later ones from being made. */
const MAKE_TIMEOUT_SECONDS = 60;

// One at a time: decoding a photo takes most of a small server's processor,
// and several screens starting together ask for several photos. There is no
// queue: a photo asked for meanwhile goes out as it is, and gets its copy when
// it is shown again. On globalThis, so every route's copy of this module
// shares it.
const shared = globalThis as unknown as { __tiedenwerkScreenCopies?: { making: { copy: string; done: Promise<boolean> } | null } };
const work = (shared.__tiedenwerkScreenCopies ??= { making: null });

async function make(original: string, copy: string): Promise<boolean> {
  const tmp = `${copy}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    const image = await sharp(original)
      .resize(SCREEN_EDGE, SCREEN_EDGE, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .timeout({ seconds: MAKE_TIMEOUT_SECONDS })
      .toBuffer();
    await mkdir(path.dirname(copy), { recursive: true });
    await writeFile(tmp, image, { flag: "wx" });
    await rename(tmp, copy);
    // Deleted from the library meanwhile: the copy must not outlive it.
    if (await exists(original)) return true;
    await rm(copy, { force: true });
    return false;
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {});
    console.error("[photos] could not make a screen-sized copy, sending the original:", err instanceof Error ? err.message : err);
    return false;
  }
}

/**
 * The screen-sized copy of a photo, made if there is none; null when there is
 * no photo or no copy can be made, "later" when there may be one next time.
 */
export async function openScreenCopy(key: string, root: string, waitMs: number = WAIT_MS): Promise<StoredObject | "later" | null> {
  const original = objectFile(BUCKET, key, root);
  const copy = copyFile(key, root);
  if (!original || !copy || !(await exists(original))) return null;
  if (!(await exists(copy))) {
    if (work.making && work.making.copy !== copy) return "later";
    work.making ??= { copy, done: make(original, copy).finally(() => { work.making = null; }) };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const made = await Promise.race([
      work.making.done,
      new Promise<"later">((resolve) => { timer = setTimeout(() => resolve("later"), waitMs); }),
    ]);
    clearTimeout(timer);
    if (made === "later") return "later";
    if (!made) return null;
  }
  try {
    const stats = await stat(copy);
    return { stats, contentType: "image/webp", body: () => Readable.toWeb(createReadStream(copy)) as ReadableStream<Uint8Array> };
  } catch {
    return null;
  }
}

/** Remove a deleted photo's copy. */
export async function removeScreenCopy(key: string, root: string): Promise<void> {
  const copy = copyFile(key, root);
  if (copy) await rm(copy, { force: true });
}

/** Remove every copy whose photo is gone, and folders left empty; returns how many. */
export async function pruneScreenCopies(root: string): Promise<number> {
  const walk = async (segments: string[]): Promise<number> => {
    const dir = path.join(root, DIR, ...segments);
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    let removed = 0;
    for (const entry of entries) {
      const next = [...segments, entry.name];
      if (entry.isDirectory()) {
        removed += await walk(next);
        continue;
      }
      // A half-written file of a copy being made right now.
      if (entry.name.endsWith(".tmp") && Date.now() - (await stat(path.join(dir, entry.name)).then((s) => s.mtimeMs, () => 0)) < 3_600_000) continue;
      const original = entry.name.endsWith(".webp") ? objectFile(BUCKET, next.join("/").slice(0, -".webp".length), root) : null;
      if (original && (await exists(original))) continue;
      await rm(path.join(dir, entry.name), { force: true });
      removed++;
    }
    if (segments.length > 0) await rmdir(dir).catch(() => {});
    return removed;
  };
  return walk([]);
}
