import { test, expect } from "@playwright/test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { QueryClient, QueryClientProvider, environmentManager } from "@tanstack/react-query";
import { GET as listPhotos } from "../src/app/api/photos/route";
import { DELETE as deletePhoto } from "../src/app/api/photos/[id]/route";
import { sweepFilesNow } from "../src/lib/files/sweep-db";
import { putObject } from "../src/lib/files/store";
import { useFamilyStore } from "../src/stores/family-store";
import type { Family } from "../src/types/database";
import { domRender } from "./helpers/dom-render";
import { STUB_DB_ORIGIN, STUB_FAMILY, installRouteDbStub, routeDbAnswer, stubCookie } from "./helpers/route-db-stub";
import { settingRows } from "./helpers/setting-rows";

/**
 * Where the app uses the screen-sized copy of an uploaded photo (#908): the
 * screensaver and the photo page show it, the list keeps its address the same
 * for an hour, and deleting a photo or the nightly tidy-up takes it away. The
 * copy itself is photo-screen-copy.spec.ts.
 */

installRouteDbStub();

const KEY = `${STUB_FAMILY}/1-big.jpg`;
const PHOTO = {
  id: "c1a0de00-0908-4000-8000-0000000000a1", storage_path: KEY, thumbnail_path: null, byte_size: 1, width: 4032, height: 3024,
  taken_at: null, taken_at_utc_offset_sec: null, taken_latitude: null, taken_longitude: null, uploaded_at: "2026-12-01T00:00:00Z",
};
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const realFetch = globalThis.fetch;
const realNow = Date.now;
const before = { files: process.env.FILES_DIR, secret: process.env.JWT_SECRET };
let root: string;

test.beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "claude-screen-copy-app-"));
  process.env.FILES_DIR = root;
  process.env.JWT_SECRET = "test-secret";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.origin === STUB_DB_ORIGIN && url.pathname.endsWith("/rpc/stored_file_references"))
      return json({ families: 1, family_ids: [STUB_FAMILY], references: [`family-photos/${KEY}`] });
    if (url.origin === STUB_DB_ORIGIN && url.pathname.endsWith("/family_photos") && (init?.method ?? "GET") === "GET") return json([PHOTO]);
    const answer = routeDbAnswer(input, init);
    if (!answer) throw new Error(`unexpected request: ${url.pathname}`);
    return answer;
  }) as typeof fetch;
});
test.afterEach(async () => {
  globalThis.fetch = realFetch;
  Date.now = realNow;
  await rm(root, { recursive: true, force: true });
  if (before.files === undefined) delete process.env.FILES_DIR;
  else process.env.FILES_DIR = before.files;
  if (before.secret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = before.secret;
});

const copyOf = (key: string) => join(root, ".screen-copies", `${key}.webp`);
async function putCopy(key: string) {
  await mkdir(dirname(copyOf(key)), { recursive: true });
  await writeFile(copyOf(key), "copy");
}

test("the photo list names the same addresses when it is read again within the hour", async () => {
  const read = async (now: number) => {
    Date.now = () => now;
    const response = await listPhotos(new NextRequest(`http://localhost/api/photos?family_id=${STUB_FAMILY}`, { headers: { cookie: stubCookie } }));
    expect(response.status).toBe(200);
    return (await response.json()).photos[0] as { url: string; screenUrl: string };
  };
  const start = Date.UTC(2026, 11, 1, 12, 10);
  const first = await read(start);
  expect(first.screenUrl).toBe(`${first.url}&screen=1`);
  expect(await read(start + 30 * 60_000)).toEqual(first);
});

test("deleting a photo deletes its copy", async () => {
  await putObject("family-photos", KEY, Buffer.from("photo"));
  await putCopy(KEY);
  const response = await deletePhoto(
    new NextRequest(`http://localhost/api/photos/${PHOTO.id}?family_id=${STUB_FAMILY}`, { method: "DELETE", headers: { cookie: stubCookie } }),
    { params: Promise.resolve({ id: PHOTO.id }) },
  );
  expect(response.status).toBe(200);
  expect(existsSync(copyOf(KEY))).toBe(false);
});

test("the nightly tidy-up removes a copy without a photo and keeps the others", async () => {
  await putObject("family-photos", KEY, Buffer.from("photo"));
  await putCopy(KEY);
  const orphan = `${STUB_FAMILY}/2-gone.jpg`;
  await putCopy(orphan);
  await sweepFilesNow();
  expect(existsSync(copyOf(orphan))).toBe(false);
  expect(existsSync(copyOf(KEY))).toBe(true);
});

test("the screensaver and the photo page show the copy, and the original where an older server names none", async () => {
  const photo = { id: "a", url: "/big-a", screenUrl: "/small-a", thumbnailUrl: "/thumb-a", width: 4032, height: 3024, takenAt: null, takenAtUtcOffsetSec: null, locationName: null, uploadedAt: "2026-12-01T00:00:00Z", byteSize: 1 };
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const href = String(input instanceof Request ? input.url : input);
    if (href.includes("/rest/v1/settings")) return json(settingRows(href, (key) => (key === "photo_source" ? { source: "upload" } : undefined)));
    if (href.startsWith("/api/photos?"))
      return json({ photos: [photo, { ...photo, id: "b", url: "/big-b", screenUrl: undefined }], total: 2 });
    if (href.includes("/api/session/token")) return json({ token: "t", expiresAt: "2999-01-01T00:00:00Z", expires_at: "2999-01-01T00:00:00Z", expiresIn: 3600 });
    return json([]);
  }) as typeof fetch;
  useFamilyStore.setState({ family: { id: STUB_FAMILY, name: "Test" } as Family });
  const dom = await domRender();
  environmentManager.setIsServer(() => false);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    const { usePhotoSource } = require("../src/hooks/use-photo-source") as typeof import("../src/hooks/use-photo-source");
    const { usePhotoLibrary } = require("../src/hooks/use-photo-library") as typeof import("../src/hooks/use-photo-library");
    const Screens = () => {
      const saver = usePhotoSource().photos;
      const page = usePhotoLibrary().photos;
      return createElement("p", null, `${saver.map((p) => p.url)}|${page.map((p) => p.url)}`);
    };
    await dom.render(createElement(QueryClientProvider, { client }, createElement(Screens)));
    for (let waited = 0; (dom.document.body.textContent ?? "").length < 2 && waited < 3_000; waited += 20) await dom.wait(20);
    await dom.wait(50);
    expect(dom.document.body.textContent).toBe("/small-a,/big-b|/small-a,/big-b");
  } finally {
    await dom.render(null);
    dom.close();
    client.clear();
    environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
    useFamilyStore.setState({ family: null });
  }
});
