import { test, expect } from "@playwright/test";
import { ArchiveUpload, PART_BYTES, type UploadResult } from "../src/lib/backup/upload";
import { uploadArchive, type SendPart } from "../src/lib/backup/upload-client";
import { isNewerBackup } from "../src/lib/backup/newer";
import { isNewerSchema } from "../src/lib/backup/restore-db";

/** A backup archive sent in parts (#905): lib/backup/upload.ts and upload-client.ts, without a server. */

const readAll = async (body: ReadableStream<Uint8Array>): Promise<UploadResult> => ({
  status: 200,
  body: Buffer.from(await new Response(body).arrayBuffer()).toString(),
});
const bytes = (s: string) => new TextEncoder().encode(s);

test("the parts arrive as one body, in order, each once", async () => {
  const up = new ArchiveUpload(9, readAll);
  expect(await up.part(0, bytes("abc"))).toEqual({ received: 3 });
  expect(await up.part(0, bytes("abc"))).toEqual({ received: 3 });
  expect(await up.part(6, bytes("ghi"))).toEqual({ outOfOrder: 3 });
  expect(await up.part(3, bytes("def"))).toEqual({ received: 6 });
  // The last one twice at once: a retry while the first is still working.
  const both = await Promise.all([up.part(6, bytes("ghi")), up.part(6, bytes("ghi"))]);
  expect(both).toEqual([{ result: { status: 200, body: "abcdefghi" } }, { result: { status: 200, body: "abcdefghi" } }]);
});

test("a refusal answers the part that caused it", async () => {
  const refused: UploadResult = { status: 403, body: "no" };
  expect(await new ArchiveUpload(9, async () => refused).part(0, bytes("abc"))).toEqual({ result: refused });
  // Read one part, then gave up on the rest.
  const up = new ArchiveUpload(9, async (body) => {
    const reader = body.getReader();
    await reader.read();
    await reader.cancel();
    return { status: 400, body: "not a backup" };
  });
  await up.part(0, bytes("abc"));
  expect(await up.part(3, bytes("def"))).toEqual({ result: { status: 400, body: "not a backup" } });
});

/** Reads like the archive route: a broken upload is an answer, and the reader is told why. */
const readOrStop = async (body: ReadableStream<Uint8Array>): Promise<UploadResult> =>
  readAll(body).catch((err: Error) => ({ status: 500, body: err.message }));
const stopped = { status: 500, body: expect.stringContaining("stopped") };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Sends `next()` every 20 ms until the upload answers; how long that took, or null after 3 s. */
async function until(up: ArchiveUpload, next: () => Promise<unknown>): Promise<number | null> {
  const start = performance.now();
  let over = false;
  void up.result.then(() => (over = true));
  while (!over && performance.now() - start < 3_000) {
    await next();
    await pause(20);
  }
  return over ? performance.now() - start : null;
}

test("an upload nobody continues ends, and lets go of the restore", async () => {
  const up = new ArchiveUpload(9, readOrStop, { idleMs: 50 });
  await up.part(0, bytes("abc"));
  expect(await up.result).toEqual(stopped);
});

test("parts that get the archive no further do not keep an upload open", async () => {
  const up = new ArchiveUpload(9, readOrStop, { idleMs: 200 });
  await up.part(0, bytes("abc"));
  let i = 0;
  expect(await until(up, () => (i++ % 2 ? up.part(0, bytes("abc")) : up.part(6, bytes("ghi"))))).not.toBeNull();
  expect(await up.result).toEqual(stopped);
  expect(up.received).toBe(3);
});

test("nor do tiny ones, however large the archive says it is", async () => {
  const up = new ArchiveUpload(1e9, readOrStop, { idleMs: 60_000, minBytesPerSecond: 1_000, slackMs: 300 });
  expect(await until(up, () => up.part(up.received, bytes("a")))).not.toBeNull();
  expect(await up.result).toEqual(stopped);
});

test("a slow upload that keeps going gets through, long after the slack is used up", async () => {
  // At 100 bytes every 20 ms or more, with 500 a second asked for.
  const up = new ArchiveUpload(4_000, readOrStop, { idleMs: 1_500, minBytesPerSecond: 500, slackMs: 400 });
  const took = await until(up, () => up.part(up.received, bytes("a".repeat(100))));
  expect(await up.result).toEqual({ status: 200, body: "a".repeat(4_000) });
  expect(took).toBeGreaterThan(500);
});

test("the page sends the file in parts and repeats one that failed on the way", async () => {
  const file = new Blob([new Uint8Array(2 * PART_BYTES + 5)]);
  const sent: number[] = [];
  const progress: Array<number | null> = [];
  const failures = [new Error("dropped"), 502, 504];
  // Cloudflare's "took too long", while the last part waits for the restore.
  const lastFailures = [524, 520];
  const send: SendPart = async (url, part, onSent) => {
    const offset = Number(new URL(url, "http://x").searchParams.get("offset"));
    const failure = offset === PART_BYTES ? failures.shift() : offset === 2 * PART_BYTES ? lastFailures.shift() : undefined;
    if (failure instanceof Error) throw failure;
    if (failure) return { status: failure, answer: "<html>", finished: false };
    sent.push(offset);
    onSent(part.size);
    const done = offset + part.size === file.size;
    return { status: 200, answer: done ? "restored" : "{}", finished: done };
  };
  expect(await uploadArchive(file, (p) => progress.push(p), send, [0, 0, 0])).toEqual({ status: 200, answer: "restored" });
  expect(sent).toEqual([0, PART_BYTES, 2 * PART_BYTES]);
  expect(progress.at(-1)).toBeNull();
  expect(progress.filter((p) => p !== null).every((p, i, all) => i === 0 || p! >= all[i - 1]!)).toBe(true);
});

test("the restore's own refusal ends the upload at once, and a dead connection does after its tries", async () => {
  const file = new Blob([new Uint8Array(3 * PART_BYTES)]);
  let calls = 0;
  const refuse: SendPart = async () => (calls++, { status: 429, answer: "slow down", finished: true });
  expect(await uploadArchive(file, () => {}, refuse, [0, 0])).toEqual({ status: 429, answer: "slow down" });
  expect(calls).toBe(1);
  calls = 0;
  const dead: SendPart = async () => {
    calls++;
    throw new Error("gone");
  };
  await expect(uploadArchive(file, () => {}, dead, [0, 0])).rejects.toThrow("gone");
  expect(calls).toBe(3);
});

test("only a backup that says it is newer counts as newer", () => {
  expect(isNewerSchema("140_x.sql", "139_y.sql")).toBe(true);
  expect(isNewerSchema("139_x.sql", "139_y.sql")).toBe(false);
  expect(isNewerSchema("99_x.sql", "139_y.sql")).toBe(false);
  for (const odd of [undefined, null, "", "next", 200]) expect(isNewerSchema(odd, "139_y.sql")).toBe(false);
  expect(isNewerSchema("140_x.sql", null)).toBe(false);
});

test("a backup from a newer version is recognised by its version, its database or its shape", () => {
  const here = { version: "1.53.0", schema: "154_x.sql" };
  const doc = (over: object = {}) => ({ format: "tiedenwerk-export", version: 2, app_version: "1.53.0", schema: "154_x.sql", ...over });
  for (const newer of [
    doc({ app_version: "1.54.0" }), // a release without a new migration
    doc({ app_version: "1.53.1", schema: undefined }),
    doc({ schema: "155_y.sql" }), // a build after the release, before the next
    doc({ version: 3, app_version: undefined, schema: undefined, data: "in another shape" }),
    doc({ format: "kinboard-export", app_version: "2.0.0" }),
  ]) expect(isNewerBackup(newer, here), JSON.stringify(newer)).toBe(true);
  for (const fine of [
    doc(), doc({ app_version: "1.52.0", schema: "001_a.sql" }), doc({ app_version: "1.53.0-rc.2" }),
    doc({ app_version: undefined, schema: undefined }), doc({ app_version: "dev" }),
    { format: "something-else", version: 9, app_version: "9.9.9" }, null, "text",
  ]) expect(isNewerBackup(fine, here), JSON.stringify(fine)).toBe(false);
  // A server that can't say its own version (a development build) goes by the database alone.
  expect(isNewerBackup(doc({ app_version: "1.54.0" }), { version: "dev", schema: "154_x.sql" })).toBe(false);
});
