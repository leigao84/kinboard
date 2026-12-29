import { test, expect } from "@playwright/test";
import { NEED_RETRY_MS, OnDemandModule, PRELOAD_RETRY_MS, type OnDemandEnv } from "../src/lib/on-demand";
import { domRender } from "./helpers/dom-render";

/**
 * The screensaver and the other parts of the shell that are fetched after the
 * first load (src/lib/on-demand.ts), on a wall screen: no network for a
 * while, or a server that has since been updated and no longer has the chunk.
 */
const chunkError = () => Object.assign(new Error("Failed to load chunk /_next/static/chunks/a.js from module 1"), { name: "ChunkLoadError" });
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

let timers: { at: number; run: () => void }[] = [];
let now = 0;

function wall(start: { online: boolean; hasChunk: boolean; mayReload?: boolean }) {
  const state = { mayReload: true, ...start, loads: 0, reloads: 0 };
  const listeners = new Set<() => void>();
  const env: OnDemandEnv = {
    serverAnswers: async () => state.online,
    mayReload: () => state.mayReload,
    reload: () => void (state.reloads += 1),
    onOnline: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    after: (ms, run) => {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => void (timers = timers.filter((t) => t !== timer));
    },
  };
  const load = async () => {
    state.loads += 1;
    if (!state.online || !state.hasChunk) throw chunkError();
    return "screensaver";
  };
  return { state, env, load, listeners, comesOnline: () => [...listeners].forEach((l) => l()) };
}

test.describe("code fetched after the first load", () => {
  test.beforeEach(() => {
    timers = [];
    now = 0;
  });

  /** Let `ms` pass, timer by timer. */
  async function pass(ms: number) {
    const until = now + ms;
    await settle();
    for (;;) {
      const next = timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers = timers.filter((t) => t !== next);
      now = next.at;
      next.run();
      await settle();
    }
    now = until;
  }

  test("once preloaded it is there without the network and without the old build", async () => {
    const { state, env, load } = wall({ online: true, hasChunk: true });
    const code = new OnDemandModule(load, {}, env);
    code.preload();
    await pass(0);
    state.online = false;
    state.hasChunk = false;
    expect(code.get()).toBe("screensaver");
    code.need();
    await pass(60_000);
    expect(state).toMatchObject({ loads: 1, reloads: 0 });
  });

  test("a preload that finds no network tries again, and never reloads the page", async () => {
    const { state, env, load } = wall({ online: false, hasChunk: true });
    const code = new OnDemandModule(load, {}, env);
    code.preload();
    await pass(PRELOAD_RETRY_MS[0]);
    expect(state.loads).toBe(2);
    state.online = true;
    state.hasChunk = false;
    await pass(24 * 3_600_000);
    expect(state.reloads).toBe(0);
    expect(code.get()).toBeNull();
    state.hasChunk = true;
    await pass(PRELOAD_RETRY_MS[2]);
    expect(code.get()).toBe("screensaver");
  });

  test("needed without a network: no reload into nothing, and it appears as soon as the network is back", async () => {
    const { state, env, load, listeners, comesOnline } = wall({ online: false, hasChunk: true });
    const code = new OnDemandModule(load, {}, env);
    let shown = 0;
    code.subscribe(() => (shown += 1));
    code.need();
    await pass(8 * 3_600_000);
    expect(state.reloads).toBe(0);
    state.online = true;
    comesOnline();
    await pass(0);
    expect(code.get()).toBe("screensaver");
    expect(shown).toBe(1);
    // Nothing left running once it is there.
    expect(listeners.size).toBe(0);
    expect(timers).toHaveLength(0);
  });

  test("needed on a screen whose build is gone from the server: it reloads onto the new one", async () => {
    const { state, env, load } = wall({ online: true, hasChunk: false });
    new OnDemandModule(load, {}, env).need();
    await pass(0);
    expect(state.reloads, "one failure can be a server that is restarting").toBe(0);
    await pass(NEED_RETRY_MS[0]);
    expect(state.reloads).toBe(1);
  });

  test("no reload over unfinished work, or for a part opened from an alarm", async () => {
    const busy = wall({ online: true, hasChunk: false, mayReload: false });
    new OnDemandModule(busy.load, {}, busy.env).need();
    const sheet = wall({ online: true, hasChunk: false });
    new OnDemandModule(sheet.load, { reloadWhenGone: false }, sheet.env).need();
    await pass(600_000);
    expect(busy.state.reloads).toBe(0);
    expect(sheet.state.reloads).toBe(0);
    busy.state.mayReload = true;
    await pass(NEED_RETRY_MS[3]);
    expect(busy.state.reloads).toBe(1);
  });

  test("a part that broke for another reason is not a reason to reload", async () => {
    const { state, env } = wall({ online: true, hasChunk: true });
    new OnDemandModule(async () => { throw new TypeError("x is undefined"); }, {}, env).need();
    await pass(600_000);
    expect(state.reloads).toBe(0);
  });

  test("stops when it is no longer wanted; a preload and a need share one request", async () => {
    const { state, env, load, listeners } = wall({ online: false, hasChunk: true });
    const code = new OnDemandModule(load, {}, env);
    const stops = [code.preload(), code.need()];
    await settle();
    expect(state.loads).toBe(1);
    stops.forEach((stop) => stop());
    await pass(3_600_000);
    expect(state.loads).toBe(1);
    expect(listeners.size).toBe(0);
  });
});

/** In a page, as the app runs it: what a reload costs is the caches the page opens from without a network. */
test.describe("two misses on a weak line, then the server answers", () => {
  for (const { path, emptied } of [
    { path: "/einkaufen", emptied: [] },
    { path: "/calendar", emptied: ["pages", "scripts"] },
  ]) {
    test(`${path}: ${emptied.length ? "the page goes onto the new build" : "the open list and its offline copy stay, and the code still arrives"}`, async () => {
      const dom = await domRender();
      const realFetch = globalThis.fetch;
      const realCaches = Object.getOwnPropertyDescriptor(globalThis, "caches");
      const deleted: string[] = [];
      let asked = 0;
      let loads = 0;
      globalThis.fetch = (async () => {
        asked += 1;
        return new Response("{}");
      }) as typeof fetch;
      Object.defineProperty(globalThis, "caches", {
        configurable: true,
        value: { keys: async () => ["pages", "scripts"], delete: async (name: string) => deleted.push(name) > 0 },
      });
      // Only the wait before the third attempt is shortened.
      const realTimeout = dom.window.setTimeout.bind(dom.window);
      dom.window.setTimeout = ((run: () => void, ms?: number) => realTimeout(run, (ms ?? 0) / 50)) as typeof dom.window.setTimeout;
      dom.window.history.replaceState(null, "", path);
      const code = new OnDemandModule(async () => {
        loads += 1;
        if (loads <= 2) throw chunkError();
        return "shell extras";
      });
      const stop = code.need();
      try {
        await expect.poll(() => code.get()).toBe("shell extras");
        expect(asked, "the server was asked, and answered").toBe(1);
        expect(deleted).toEqual(emptied);
      } finally {
        stop();
        dom.close();
        globalThis.fetch = realFetch;
        if (realCaches) Object.defineProperty(globalThis, "caches", realCaches);
        else delete (globalThis as { caches?: unknown }).caches;
      }
    });
  }
});
