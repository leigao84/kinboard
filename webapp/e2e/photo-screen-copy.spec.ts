import { test, expect } from "@playwright/test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { GET } from "../src/app/storage/v1/object/sign/[...path]/route";
import { SCREEN_EDGE, openScreenCopy, pruneScreenCopies } from "../src/lib/files/screen-copy";
import { signedObjectUrl, steadyTtl, verifySignedObject } from "../src/lib/files/signed";
import { putObject, removeObjects } from "../src/lib/files/store";
import { toClientPhotos, type FamilyPhotoRow } from "../src/lib/photo-facts";

/**
 * An uploaded photo in the size a screen shows it (#908): a wall screen used
 * to download and decode the camera's twelve megapixels for a panel of two,
 * and to download them again every half hour because the URL had changed.
 */

const FAM = "c1a0de00-0908-4000-8000-0000000000f1";
const KEY = `${FAM}/1-big.jpg`;
let root: string;
const before = { files: process.env.FILES_DIR, secret: process.env.JWT_SECRET };

test.beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "claude-screen-copy-"));
  process.env.FILES_DIR = root;
  process.env.JWT_SECRET = "test-secret";
});
test.afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  if (before.files === undefined) delete process.env.FILES_DIR;
  else process.env.FILES_DIR = before.files;
  if (before.secret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = before.secret;
});

/** A picture with enough in it that its size says something. */
const jpeg = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 30 } } }).jpeg().toBuffer();
const get = (url: string) => {
  const path = decodeURI(new URL(url, "http://x").pathname).split("/sign/")[1].split("/");
  return GET(new NextRequest(new URL(url, "http://localhost")), { params: Promise.resolve({ path }) });
};
const row = (over: Partial<FamilyPhotoRow> = {}): FamilyPhotoRow => ({
  id: "p", storage_path: KEY, thumbnail_path: null, byte_size: 1, width: 4032, height: 3024, taken_at: null,
  taken_at_utc_offset_sec: null, taken_latitude: null, taken_longitude: null, uploaded_at: "2026-12-01T00:00:00Z", ...over,
});
const urls = (over?: Partial<FamilyPhotoRow>) =>
  toClientPhotos([row(over)], (path) => signedObjectUrl("family-photos", path, 3600), new Map())[0];
/** The smaller picture, once it has been made: until then the original comes. */
const small = async (url: string) => {
  for (let tries = 0; ; tries++) {
    const response = await get(url);
    if (response.headers.get("content-type") === "image/webp" || tries > 100) return response;
    await new Promise((r) => setTimeout(r, 100));
  }
};
const copyOf = (key: string) => join(root, ".screen-copies", `${key}.webp`);

test("the screen gets a smaller picture of the same shape, the original stays as it is", async () => {
  const original = await jpeg(4032, 3024);
  await putObject("family-photos", KEY, original);
  const photo = urls();

  const response = await small(photo.screenUrl!);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/webp");
  expect(response.headers.get("cache-control")).toBe("private, max-age=3600");
  const body = Buffer.from(await response.arrayBuffer());
  expect(await sharp(body).metadata()).toMatchObject({ width: SCREEN_EDGE, height: 1920 });
  expect(body.byteLength).toBeLessThan(original.byteLength / 2);

  expect(Buffer.from(await (await get(photo.url!)).arrayBuffer()).equals(original)).toBe(true);

  // Made once: asked again, by several screens at once, it is the same file.
  const made = (await stat(copyOf(KEY))).mtimeMs;
  await Promise.all([get(photo.screenUrl!), get(photo.screenUrl!)]);
  expect((await stat(copyOf(KEY))).mtimeMs).toBe(made);
});

test("a photo no larger than that is sent as it is", async () => {
  const photo = urls({ width: 1600, height: 1200 });
  expect(photo.screenUrl).toBe(photo.url);
});

test("a photo no copy can be made of is sent as it is rather than not at all", async () => {
  await putObject("family-photos", KEY, Buffer.from("not a picture"));
  const response = await get(urls().screenUrl!);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("not a picture");
  expect(response.headers.get("cache-control"), "nothing better is coming").toBe("private, max-age=3600");
});

test("while one copy is being made, another photo is sent as it is, and gets its copy later", async () => {
  const other = `${FAM}/2-other.jpg`;
  const originals = new Map<string, Buffer>();
  for (const key of [KEY, other]) {
    originals.set(key, await jpeg(4032, 3024));
    await putObject("family-photos", key, originals.get(key)!);
  }
  const url = (key: string) => urls({ storage_path: key }).screenUrl!;
  const first = openScreenCopy(KEY, root, 60_000);
  await new Promise((r) => setTimeout(r, 50));
  expect(await openScreenCopy(other, root, 60_000)).toBe("later");
  const meanwhile = await get(url(other));
  expect(existsSync(copyOf(KEY)), "the first copy is still being made").toBe(false);
  expect(existsSync(copyOf(other))).toBe(false);
  expect(meanwhile.headers.get("content-type")).toBe("image/jpeg");
  // Not for an hour, or the screen would keep the big one under the small one's address.
  expect(meanwhile.headers.get("cache-control")).toBe("private, max-age=60");
  expect(Buffer.from(await meanwhile.arrayBuffer()).equals(originals.get(other)!)).toBe(true);

  expect(await first).toMatchObject({ contentType: "image/webp" });
  expect((await small(url(other))).headers.get("content-type")).toBe("image/webp");
});

test("a copy that takes long is not waited for, and is there the next time", async () => {
  await putObject("family-photos", KEY, await jpeg(4032, 3024));
  expect(await openScreenCopy(KEY, root, 1)).toBe("later");
  expect(existsSync(copyOf(KEY))).toBe(false);
  await expect.poll(() => existsSync(copyOf(KEY)), { timeout: 30_000 }).toBe(true);
  expect((await get(urls().screenUrl!)).headers.get("content-type")).toBe("image/webp");
});

test("the smaller picture needs the same signature, and only photos have one", async () => {
  await putObject("family-photos", KEY, await jpeg(3000, 2000));
  expect((await get(urls().screenUrl!.replace(/sig=./, "sig=x"))).status).toBe(404);
  expect(existsSync(copyOf(KEY))).toBe(false);
  await putObject("recipe-images", KEY, Buffer.from("recipe"));
  expect(await (await get(`${signedObjectUrl("recipe-images", KEY, 3600)}&screen=1`)).text()).toBe("recipe");
});

test("a photo that is gone takes its copy with it, and the other photos keep theirs", async () => {
  const other = `${FAM}/2-other.jpg`;
  for (const key of [KEY, other]) {
    await putObject("family-photos", key, await jpeg(3000, 2000));
    expect((await small(urls({ storage_path: key }).screenUrl!)).headers.get("content-type")).toBe("image/webp");
  }
  await removeObjects("family-photos", [KEY]);
  expect((await get(urls().screenUrl!)).status, "a copy alone is never sent").toBe(404);
  await writeFile(`${copyOf(KEY)}.ab.tmp`, "being made");
  expect(await pruneScreenCopies(root)).toBe(1);
  expect(existsSync(copyOf(KEY))).toBe(false);
  expect(existsSync(copyOf(other))).toBe(true);
  expect(await readFile(`${copyOf(KEY)}.ab.tmp`, "utf8")).toBe("being made");
});

test("the same photo keeps its URL within the hour, and every URL lives at least one", () => {
  const url = (now: number) => signedObjectUrl("family-photos", KEY, steadyTtl(3600, now), now);
  const start = Date.UTC(2026, 11, 1, 12, 0, 1);
  // The library is read again every half hour.
  expect(url(start + 30 * 60_000)).toBe(url(start));
  expect(url(start + 61 * 60_000)).not.toBe(url(start));
  for (const minutes of [0, 1, 29, 58, 59, 60]) {
    const now = start + minutes * 60_000;
    const query = new URL(url(now), "http://x").searchParams;
    const valid = (at: number) => verifySignedObject("family-photos", KEY, query.get("exp"), query.get("sig"), at);
    expect(valid(now + 3_599_000), `after ${minutes} min`).toBe(true);
    expect(valid(now + 7_201_000), `after ${minutes} min`).toBe(false);
  }
});
