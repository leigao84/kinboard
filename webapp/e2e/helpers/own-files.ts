import { test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A FILES_DIR of the spec's own while its tests run, removed after them, for
 * a spec that calls the file routes in its own process. Call it once at the
 * top level, before the spec's own hooks; it returns the folder.
 *
 * Specs run on several workers. In a shared folder one sees the other's
 * photos come and go, and a restore from a .zip empties `.restore`, where the
 * other's restore may be unpacking: a server runs one restore at a time and
 * takes whatever is there for left over.
 */
export function ownFiles(name: string): string {
  const dir = join(tmpdir(), `e2e-files-${name}-${randomUUID()}`);
  const before = process.env.FILES_DIR;
  test.beforeAll(async () => {
    await mkdir(dir, { recursive: true });
    process.env.FILES_DIR = dir;
  });
  test.afterAll(async () => {
    if (before === undefined) delete process.env.FILES_DIR;
    else process.env.FILES_DIR = before;
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}
