import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { NextRequest } from "next/server";
import { lanPeer } from "./helpers/test-peer";
import { zipChunks } from "../src/lib/backup/zip";
import { POST as restoreArchive } from "../src/app/api/import/archive/route";

/**
 * A disk that fills up, or a volume that goes away, while a backup archive is
 * being unpacked (#905). The write error had no listener: the request never
 * answered, and every later restore got "Another backup is being restored"
 * until the container was restarted.
 *
 * The real route on a server without a family (a PostgREST that counts none).
 * The staged file is /dev/full, which refuses every byte like a full disk.
 */

const ENV = ["POSTGREST_URL", "TIEDENWERK_SERVICE_ROLE_KEY", "FILES_DIR"] as const;
const before = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const realCreate = fs.createWriteStream;
let server: Server;
let dir = "";

test.skip(!fs.existsSync("/dev/full"), "needs /dev/full");
test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  server = createServer((_req, res) => res.writeHead(200, { "content-range": "*/0", "content-type": "application/json" }).end());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  dir = await mkdtemp(join(tmpdir(), "restore-disk-"));
  process.env.POSTGREST_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.TIEDENWERK_SERVICE_ROLE_KEY = "claude-test-key";
  process.env.FILES_DIR = dir;
});

test.afterEach(() => {
  fs.createWriteStream = realCreate;
});

test.afterAll(async () => {
  for (const k of ENV) {
    if (before[k] === undefined) delete process.env[k];
    else process.env[k] = before[k];
  }
  server.close();
  await rm(dir, { recursive: true, force: true });
});

/** One photo of `size` bytes, sent to the route in 64 KB pieces; its answer, or "no answer" after five seconds. */
async function restore(size: number) {
  const photo = Buffer.alloc(size, 7);
  const parts: Uint8Array[] = [];
  for await (const c of zipChunks([{ name: "files/family-photos/fam/1-a.jpg", size, crc: async () => crc32(photo), body: async function* () { yield photo; } }])) parts.push(c);
  const zip = Buffer.concat(parts);
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (at >= zip.length) return c.close();
      c.enqueue(new Uint8Array(zip.subarray(at, (at += 65_536))));
    },
  });
  const init = { method: "POST", body, duplex: "half", headers: lanPeer("10.95") };
  const answer = restoreArchive(new NextRequest("http://localhost:3000/api/import/archive", init as ConstructorParameters<typeof NextRequest>[1]));
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<"no answer">((resolve) => (timer = setTimeout(() => resolve("no answer"), 5_000)));
  const res = await Promise.race([answer, late]).finally(() => clearTimeout(timer));
  return res === "no answer" ? res : { status: res.status, json: await res.json() };
}

for (const [what, size] of [["a small file", 1_000], ["a file larger than the write buffer", 3_000_000]] as const) {
  test(`the disk fills up on ${what}: it says so, clears up, and the next restore may start`, async () => {
    fs.createWriteStream = (() => realCreate("/dev/full")) as typeof realCreate;
    expect(await restore(size)).toEqual({ status: 507, json: expect.objectContaining({ error: "not_enough_space" }) });
    expect(await readdir(dir), "the staging folder is gone").toEqual([]);

    // Not 409: it gets as far as finding no backup document in the archive.
    fs.createWriteStream = realCreate;
    expect(await restore(size)).toEqual({ status: 400, json: { error: expect.stringContaining("no backup document") } });
    expect(await readdir(dir)).toEqual([]);
  });
}

test("any other write error ends the restore too", async () => {
  fs.createWriteStream = (() => realCreate(join(dir, "gone", "0"))) as typeof realCreate;
  expect(await restore(1_000)).toMatchObject({ status: 500 });
  fs.createWriteStream = realCreate;
  expect(await restore(1_000)).toMatchObject({ status: 400 });
});
