import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import vm from "node:vm";

/**
 * What the service worker does with a file it already holds, run in a sandbox
 * with a counting cache and network (#908). It fetched and stored every script
 * again on every page load, several megabytes of files whose names carry their
 * content's hash; a file that keeps its name still has to be refreshed.
 */
const ORIGIN = "https://tiedenwerk.example";

function worker({ stamped = true, online = true } = {}) {
  let src = readFileSync("public/sw.js", "utf8");
  if (stamped) src = src.replaceAll("__TIEDENWERK_VERSION__", "1.2.3").replaceAll("__TIEDENWERK_REVISION__", "abc1234");
  const handlers: Record<string, (e: unknown) => void> = {};
  const log = { fetched: [] as string[], stored: [] as string[] };
  const path = (r: { url: string }) => new URL(r.url).pathname;
  vm.runInNewContext(src, {
    self: { addEventListener: (t: string, h: (e: unknown) => void) => (handlers[t] = h) },
    location: { origin: ORIGIN },
    caches: {
      match: async (r: { url: string }) => ({ from: "cache", path: path(r) }),
      open: async () => ({ put: async (r: { url: string }) => void log.stored.push(path(r)) }),
    },
    fetch: async (r: { url: string }) => {
      log.fetched.push(path(r));
      if (!online) throw new TypeError("offline");
      return { ok: true, clone: () => ({}) };
    },
    console, URL, Promise, setTimeout, clearTimeout,
  });
  return {
    log,
    async load(pathname: string, destination: string) {
      let answer: Promise<unknown> | undefined;
      handlers.fetch({ request: { url: ORIGIN + pathname, mode: "cors", destination }, respondWith: (p: Promise<unknown>) => (answer = p) });
      const response = await answer;
      await new Promise((r) => setTimeout(r, 10));
      return response;
    },
  };
}

test("a build file that is cached is neither fetched nor stored again", async () => {
  const sw = worker();
  expect(await sw.load("/_next/static/chunks/0sz917yaxeeir.js", "script")).toMatchObject({ from: "cache" });
  expect(await sw.load("/_next/static/media/inter.woff2", "font")).toMatchObject({ from: "cache" });
  expect(sw.log).toMatchObject({ fetched: [], stored: [] });
});

test("a file that keeps its name is still refreshed behind the cached copy", async () => {
  const sw = worker();
  expect(await sw.load("/icons/icon-192.svg", "image")).toMatchObject({ from: "cache" });
  expect(sw.log).toMatchObject({ fetched: ["/icons/icon-192.svg"], stored: ["/icons/icon-192.svg"] });
});

test("in development, where a chunk keeps its name, chunks are refreshed too", async () => {
  const sw = worker({ stamped: false });
  await sw.load("/_next/static/chunks/app.js", "script");
  expect(sw.log.stored).toEqual(["/_next/static/chunks/app.js"]);
});

test("offline, the refresh fails quietly and the copy stays", async () => {
  const unhandled: unknown[] = [];
  const note = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", note);
  try {
    const sw = worker({ online: false });
    expect(await sw.load("/icons/icon-192.svg", "image")).toMatchObject({ from: "cache" });
    await new Promise((r) => setTimeout(r, 50));
    expect(sw.log).toMatchObject({ fetched: ["/icons/icon-192.svg"], stored: [] });
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", note);
  }
});
