import { expect, test } from "@playwright/test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { POST as catalogueUpload } from "../src/app/api/catalogue/upload-image/route";
import { POST as goalUpload } from "../src/app/api/pocket-money/goal-image-upload/route";
import { POST as recipeUpload } from "../src/app/api/recipes/upload-image/route";
import { POST as vehicleUpload } from "../src/app/api/vehicles/upload-image/route";
import { STUB_FAMILY, installRouteDbStub, routeDbAnswer, stubCookie } from "./helpers/route-db-stub";

/**
 * The four picture uploads (a recipe, a device in the catalogue, a car, a
 * savings goal): a signed-in family's JPEG, PNG or WebP up to 5 MB is stored
 * in that family's folder as a WebP of its own, upright and without the
 * camera's metadata, and everything else is refused with nothing written.
 *
 * The handlers run in process, on a stub session and a folder of the test's own.
 */
installRouteDbStub();

const OTHER_FAMILY = "c1a0de00-5e55-4000-8000-0000000fa002";
const MB = 1024 * 1024;

/** A 3000x2000 picture held sideways, as a phone stores it: turned by EXIF, with the place it was taken. */
const sideways = () =>
  sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#a855f7" } })
    .withMetadata({ orientation: 6 })
    .withExifMerge({ IFD0: { Make: "claude-camera" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "52/1 30/1 0/1" } });
let PNG: Buffer;
let JPEG: Buffer;
let WEBP: Buffer;
/** The JPEG with bytes after its end, which a decoder ignores: a real picture of exactly this size. */
const jpegOf = (size: number) => Buffer.concat([JPEG, Buffer.alloc(size - JPEG.length)]);

const realFetch = globalThis.fetch;
const realFilesDir = process.env.FILES_DIR;
let root = "";

test.beforeAll(async () => {
  JPEG = await sideways().jpeg().toBuffer();
  WEBP = await sideways().webp().toBuffer();
  PNG = await sharp({ create: { width: 40, height: 30, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const db = routeDbAnswer(input, init);
    if (db) return db;
    throw new TypeError("fetch failed");
  }) as typeof fetch;
});
test.afterAll(() => {
  globalThis.fetch = realFetch;
});
test.beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "e2e-upload-image-"));
  process.env.FILES_DIR = root;
});
test.afterEach(() => {
  if (realFilesDir === undefined) delete process.env.FILES_DIR;
  else process.env.FILES_DIR = realFilesDir;
  rmSync(root, { recursive: true, force: true });
});

/** Every file under the storage folder, as paths inside it. */
const stored = () =>
  readdirSync(root, { recursive: true }).map(String).filter((p) => statSync(join(root, p)).isFile());

const file = (type: string, bytes: Buffer = PNG) => new File([new Uint8Array(bytes)], "picture", { type });

function request(fields: Record<string, string | File>, cookie: string | null = stubCookie) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return new NextRequest("http://localhost/api/upload-image", { method: "POST", body, headers: cookie ? { cookie } : {} });
}

for (const { name, bucket, edge, POST } of [
  { name: "recipes", bucket: "recipe-images", edge: 1600, POST: recipeUpload },
  { name: "catalogue", bucket: "device-images", edge: 1200, POST: catalogueUpload },
  { name: "vehicles", bucket: "vehicle-images", edge: 1600, POST: vehicleUpload },
  { name: "goals", bucket: "goal-images", edge: 1200, POST: goalUpload },
]) {
  test.describe(`${name}/upload-image`, () => {
    test("stores the picture in the family's folder and answers its address", async () => {
      const res = await POST(request({ image: file("image/png"), family_id: STUB_FAMILY }));
      const body = await res.json();
      expect(res.status, JSON.stringify(body)).toBe(200);
      expect(body.path).toMatch(new RegExp(`^${STUB_FAMILY}/\\d+-[^/]+\\.webp$`));
      expect(body.url).toBe(`/storage/v1/object/public/${bucket}/${body.path}`);
      expect(stored()).toEqual([join(bucket, body.path)]);
      // Small stays small, and a cut-out keeps its transparent background.
      const kept = await sharp(readFileSync(join(root, bucket, body.path))).metadata();
      expect([kept.format, kept.width, kept.height, kept.hasAlpha]).toEqual(["webp", 40, 30, true]);
    });

    test("keeps the picture upright and scaled, and nothing the camera wrote beside it", async () => {
      for (const [type, bytes] of [["image/jpeg", JPEG], ["image/webp", WEBP]] as const) {
        const taken = await sharp(bytes).metadata();
        expect([taken.width, taken.orientation, taken.exif?.includes("claude-camera")], type).toEqual([3000, 6, true]);
        const res = await POST(request({ image: file(type, bytes), family_id: STUB_FAMILY }));
        const { path } = await res.json();
        const data = readFileSync(join(root, bucket, path));
        const kept = await sharp(data).metadata();
        expect([kept.format, kept.width, kept.height], type).toEqual(["webp", Math.round((edge * 2) / 3), edge]);
        expect([kept.exif, kept.xmp, kept.iptc, kept.orientation], type).toEqual([undefined, undefined, undefined, undefined]);
        expect(data.includes("claude-camera"), type).toBe(false);
      }
    });

    test("refuses a file that is not the picture it says it is", async () => {
      const realWarn = console.warn;
      console.warn = () => {}; // the route logs why
      try {
        const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
        for (const bytes of [Buffer.from("not a picture"), svg, JPEG.subarray(0, 40), Buffer.alloc(0)]) {
          const res = await POST(request({ image: file("image/png", bytes), family_id: STUB_FAMILY }));
          expect(res.status).toBe(400);
        }
      } finally {
        console.warn = realWarn;
      }
      expect(stored()).toEqual([]);
    });

    test("takes exactly 5 MB and refuses one byte more", async () => {
      expect((await POST(request({ image: file("image/jpeg", jpegOf(5 * MB)), family_id: STUB_FAMILY }))).status).toBe(200);
      expect(stored()).toHaveLength(1);
      const res = await POST(request({ image: file("image/jpeg", jpegOf(5 * MB + 1)), family_id: STUB_FAMILY }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain("too large");
      expect(stored()).toHaveLength(1);
    });

    test("refuses what is not a JPEG, PNG or WebP", async () => {
      for (const type of ["image/svg+xml", "image/gif", "text/html", "application/pdf", ""]) {
        const res = await POST(request({ image: file(type), family_id: STUB_FAMILY }));
        expect(res.status, type).toBe(400);
        expect((await res.json()).error, type).toContain("Invalid file type");
      }
      expect(stored()).toEqual([]);
    });

    test("refuses another family's id, a missing one, a missing picture and a caller who is not signed in", async () => {
      const image = file("image/png");
      expect((await POST(request({ image, family_id: OTHER_FAMILY }))).status, "another family").toBe(401);
      expect((await POST(request({ image }))).status, "no family_id").toBe(400);
      expect((await POST(request({ family_id: STUB_FAMILY }))).status, "no picture").toBe(400);
      expect((await POST(request({ image, family_id: STUB_FAMILY }, null))).status, "not signed in").toBe(401);
      expect(stored()).toEqual([]);
    });

    test("without a storage folder it says what is missing", async () => {
      delete process.env.FILES_DIR;
      const res = await POST(request({ image: file("image/webp"), family_id: STUB_FAMILY }));
      expect(res.status).toBe(503);
      expect((await res.json()).error).toContain("storage volume");
    });
  });
}
