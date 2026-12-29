import { expect, test } from "@playwright/test";
import { act, createElement } from "react";
import { QueryClient, QueryClientProvider, environmentManager } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import en from "../messages/en.json";
import { LIE_MS, REST_MS, SNOW_FILL_MS, floorPace, roamWeather, type Roamer } from "../src/lib/creatures/roam";
import { MOTION_STORAGE_KEY } from "../src/lib/motion";
import { useFamilyStore } from "../src/stores/family-store";
import { useFloorWeather } from "../src/stores/home-weather";
import type { Family } from "../src/types/database";
import { domRender, type DomRender } from "./helpers/dom-render";

/**
 * The creatures' floor draws only while something on it changes. Standing
 * still (Reduced animations) or asleep for the night it used to run the
 * animation loop on, day and night, over an unchanged picture.
 */

const calm = roamWeather([], 0);
const snow = roamWeather(["snow"], 0);
const roamer = (over: Partial<Roamer>): Roamer => ({ id: "a", x: 100, dir: 1, state: "idle", until: 0, since: 0, target: 0, partner: null, egg: false, ...over });

test("the pace: frames while anyone moves, a slow beat while snow settles, nothing at rest", () => {
  expect(floorPace([roamer({})], false, 5000, calm)).toBe("frame");
  expect(floorPace([roamer({})], true, 5000, calm)).toBe("wait");
  expect(floorPace([roamer({ snow: 0.4 })], true, 5000, snow)).toBe("rest");
  expect(floorPace([roamer({ snow: 1 })], true, 5000, snow)).toBe("wait");
  expect(floorPace([roamer({ snow: 1 })], true, 5000, calm)).toBe("rest"); // melting
  const asleep = roamer({ state: "asleep", since: 1000 });
  // Still lying down, then asleep; one awake keeps the frames going.
  expect(floorPace([asleep], false, 1000 + LIE_MS, calm)).toBe("frame");
  expect(floorPace([asleep], false, 1001 + LIE_MS, calm)).toBe("wait");
  expect(floorPace([asleep, roamer({ id: "b" })], false, 9000, calm)).toBe("frame");
});

test.describe("on screen", () => {
  const realFetch = globalThis.fetch;
  let dom: DomRender;
  let client: QueryClient;
  let frames = 0;
  let bedtime: { sleep: string; wake: string };
  const AWAKE = { sleep: "12:00", wake: "12:00" };
  const utc = (inMinutes: number) => new Date(Date.now() + inMinutes * 60_000).toISOString().slice(11, 16);
  const NIGHT = { sleep: utc(-60), wake: utc(120) };

  test.beforeEach(async () => {
    frames = 0;
    bedtime = AWAKE;
    useFamilyStore.setState({ family: { id: "fam-rest", name: "Test" } as Family });
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/people")) return json([{ id: "kid", family_id: "fam-rest", name: "Ana", is_child: true, color: "#56B6E8" }]);
      if (url.includes("/creatures")) return json([{ id: "c", family_id: "fam-rest", person_id: "kid", species: "dragon", style: "storybook", look: {}, active: true, grows_with: "points", stage: 1, created_at: "2026-01-01T00:00:00Z" }]);
      // One setting or several in one request: a row for each one asked for.
      const settings = Object.entries({ creature_bedtime: bedtime, creatures_on_home: true }).filter(([key]) => url.includes(key));
      if (settings.length > 0) return json(settings.map(([key, value]) => ({ key, value })));
      if (url.includes("time-zone")) return json({ server: "UTC" });
      if (url.includes("pocket-money")) return json({ accounts: [] });
      return json([]);
    }) as typeof fetch;
    dom = await domRender();
    Object.defineProperty(dom.window.HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
    const raf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (fn) => {
      if (/creatures-on-home/.test(new Error().stack ?? "")) frames++;
      // jsdom's timestamps count from its own window's start; a browser's are on performance.now()'s clock.
      return raf(() => fn(performance.now()));
    };
    environmentManager.setIsServer(() => false);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });
  test.afterEach(async () => {
    await dom.render(null);
    dom.close();
    client.clear();
    environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
    globalThis.fetch = realFetch;
    useFamilyStore.setState({ family: null });
    useFloorWeather.setState({ home: { effects: [], gust: 0 } });
  });

  const kid = () => dom.document.querySelector<HTMLElement>('[data-testid="home-creature"]');
  async function mount(motion: "reduced" | "auto") {
    dom.window.localStorage.setItem(MOTION_STORAGE_KEY, motion);
    const { CreaturesOnHome } = require("../src/components/creatures-on-home") as typeof import("../src/components/creatures-on-home");
    await dom.render(
      createElement(QueryClientProvider, { client },
        createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC" } as never, createElement(CreaturesOnHome))),
    );
    for (let i = 0; i < 100 && !kid()?.style.transform; i++) await dom.wait(25);
    expect(kid()?.style.transform).toContain("translate3d");
    await dom.wait(300);
  }
  /** The floor's animation frames over `ms`. */
  const framesOver = async (ms: number) => {
    const before = frames;
    await dom.wait(ms);
    return frames - before;
  };

  test("Reduced: drawn once, then no frames; bedtime and snow wake it", async () => {
    await mount("reduced");
    // One or two at most, should a query or the minute redraw the floor meanwhile; the loop ran about 90.
    expect(await framesOver(1500)).toBeLessThanOrEqual(2);

    // Snow: a slow beat while it settles.
    await act(async () => useFloorWeather.getState().setFloorWeather("home", ["snow"], 0));
    const settling = await framesOver(REST_MS * 2.5);
    expect(settling).toBeGreaterThan(0);
    expect(settling).toBeLessThan(10);
    const cover = Number(dom.document.querySelector<HTMLElement>('[data-testid="home-creature-snow"]')!.dataset.cover);
    // At the pace it settles at in full motion.
    expect(cover).toBeGreaterThan((REST_MS * 0.9) / SNOW_FILL_MS);
    expect(cover).toBeLessThan((REST_MS * 3) / SNOW_FILL_MS);
    await act(async () => useFloorWeather.getState().setFloorWeather("home", [], 0));

    bedtime = NIGHT;
    await act(async () => void (await client.invalidateQueries()));
    for (let i = 0; i < 40 && kid()?.dataset.lying !== "true"; i++) await dom.wait(25);
    expect(kid()?.dataset.lying).toBe("true");
  });

  test("full motion: frames while awake, none once everyone sleeps, and up again in the morning", async () => {
    await mount("auto");
    expect(await framesOver(1000)).toBeGreaterThan(20);
    bedtime = NIGHT;
    await act(async () => void (await client.invalidateQueries()));
    for (let i = 0; i < 40 && kid()?.dataset.state !== "asleep"; i++) await dom.wait(25);
    expect(kid()?.dataset.state).toBe("asleep");
    await dom.wait(LIE_MS + 200);
    expect(kid()?.dataset.lying).toBe("true");
    expect(await framesOver(1000)).toBeLessThanOrEqual(2);
    bedtime = AWAKE;
    await act(async () => void (await client.invalidateQueries()));
    for (let i = 0; i < 40 && kid()?.dataset.lying === "true"; i++) await dom.wait(25);
    expect(kid()?.dataset.state).toBe("egg");
    expect(await framesOver(1000)).toBeGreaterThan(20);
  });
});
