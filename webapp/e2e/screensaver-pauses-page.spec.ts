import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentType } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider, environmentManager } from "@tanstack/react-query";
import { useFamilyStore } from "../src/stores/family-store";
import { useQuotes } from "../src/hooks/use-stonks";
import { useRotatingPhoto } from "../src/components/widgets/photos-widget";
import { NightClock } from "../src/components/night-clock";
import { NIGHT_CLOCK_MS, nightClockSpot } from "../src/lib/screensaver-night";
import type { Family } from "../src/types/database";
import en from "../messages/en.json";
import { domRender, type DomRender } from "./helpers/dom-render";

/**
 * What the page does while the screensaver covers it: its cards stop turning
 * and quotes are not asked for, until somebody wakes the screen. And the night
 * clock, which is the one thing lit all night, moves across the whole screen.
 */

const FAMILY = "fam-covered";
const realFetch = globalThis.fetch;
const realSetInterval = globalThis.setInterval;
const realClearInterval = globalThis.clearInterval;
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

let dom: DomRender;
let client: QueryClient;
/** The running intervals the components started, by their length. */
let intervals: Map<number, { run: () => void; ms: number }>;
let quotesAsked: number;

test.beforeEach(async () => {
  intervals = new Map();
  quotesAsked = 0;
  let next = 1e6;
  globalThis.setInterval = ((run: () => void, ms: number) => {
    // jsdom's own animation frames.
    if (ms < 1000) return realSetInterval(run, ms);
    intervals.set(++next, { run, ms });
    return next;
  }) as unknown as typeof setInterval;
  globalThis.clearInterval = ((id: number) => void (intervals.delete(id) || realClearInterval(id))) as typeof clearInterval;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/api/stonks/quote")) {
      quotesAsked++;
      return json({ quotes: [] });
    }
    return json([]);
  }) as typeof fetch;
  dom = await domRender();
  // Cards read what this browser dismissed.
  Object.defineProperty(globalThis, "localStorage", { value: dom.window.localStorage, configurable: true });
  environmentManager.setIsServer(() => false);
  useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
});
test.afterEach(() => {
  dom.close();
  environmentManager.setIsServer(() => typeof window === "undefined");
  delete (globalThis as { localStorage?: Storage }).localStorage;
  client.clear();
  useFamilyStore.setState({ family: null });
  globalThis.fetch = realFetch;
  globalThis.setInterval = realSetInterval;
  globalThis.clearInterval = realClearInterval;
});

const show = (Component: ComponentType) =>
  dom.render(
    createElement(
      NextIntlClientProvider,
      { locale: "en", messages: en, timeZone: "UTC" } as never,
      createElement(QueryClientProvider, { client }, createElement(Component)),
    ),
  );
const cover = async (on: boolean) => {
  await act(async () => {
    dom.document.documentElement.toggleAttribute("data-screensaver", on);
  });
  await dom.wait(20);
};
const running = (ms: number) => [...intervals.values()].filter((i) => i.ms === ms).length;

test("quotes are not asked for under the screensaver, and are again on wake", async () => {
  await show(() => {
    useQuotes(["ACME"]);
    return null;
  });
  await dom.wait(20);
  expect(quotesAsked).toBe(1);
  expect(running(30_000)).toBe(1);
  await cover(true);
  expect(running(30_000)).toBe(0);
  expect(quotesAsked).toBe(1);
  await cover(false);
  expect(quotesAsked).toBe(2);
  expect(running(30_000)).toBe(1);
});

const { StonksWidget } = require("../src/components/widgets/stonks-widget") as typeof import("../src/components/widgets/stonks-widget");
const { VehiclesWidget } = require("../src/components/widgets/vehicles-widget") as typeof import("../src/components/widgets/vehicles-widget");
const { StonksHomeWidget } = require("../src/components/layouts/home-widgets/stonks") as typeof import("../src/components/layouts/home-widgets/stonks");
const { VehiclesHomeWidget } = require("../src/components/layouts/home-widgets/vehicles") as typeof import("../src/components/layouts/home-widgets/vehicles");

const box = { width: 400, height: 300 };
const two = (make: (id: string) => object) => [make("a"), make("b")];
const CARDS: Array<[string, number, ComponentType]> = [
  ["stocks card", 8_000, StonksWidget],
  ["vehicles card", 8_000, VehiclesWidget],
  ["stocks in a designed Home", 8_000, () => createElement(StonksHomeWidget, { box } as never)],
  ["vehicles in a designed Home", 8_000, () => createElement(VehiclesHomeWidget, { box } as never)],
  ["photo", 20_000, () => createElement("p", null, useRotatingPhoto().photos.length)],
];
for (const [name, ms, Card] of CARDS) {
  test(`the ${name} stops turning under the screensaver`, async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/api/tickers")) return json({ tickers: two((id) => ({ id, symbol: id, driver_id: "yahoo-finance", nickname: id })) });
      if (url.includes("/api/vehicles")) return json({ vehicles: two((id) => ({ id, nickname: id, driver_id: "generic", config: {} })) });
      if (url.includes("/api/stonks/quote")) return json({ quotes: [] });
      if (url.includes("/api/photos")) return json({ photos: two((id) => ({ id, url: `/${id}.jpg` })), total: 2 });
      if (url.includes("/settings") && url.includes("photo_source")) return json([{ key: "photo_source", value: { source: "upload" } }]);
      return json([]);
    }) as typeof fetch;
    await show(Card);
    await expect.poll(async () => (await dom.wait(20), running(ms))).toBe(1);
    await cover(true);
    expect(running(ms)).toBe(0);
    await cover(false);
    expect(running(ms)).toBe(1);
  });
}

test("the night clock moves to another place on the screen", async () => {
  await show(() => createElement(NightClock, { hours: "02", minutes: "17" }));
  const digits = dom.document.querySelector<HTMLElement>("[data-testid=night-clock-digits]")!;
  const before = { left: digits.style.left, top: digits.style.top };
  expect(digits.textContent).toBe("02:17");
  expect(digits.style.opacity).toBe("1");
  const timer = [...intervals.values()].find((i) => i.ms === NIGHT_CLOCK_MS)!;
  await act(async () => timer.run());
  // It fades out where it stands, and only then moves.
  expect({ left: digits.style.left, top: digits.style.top, opacity: digits.style.opacity }).toEqual({ ...before, opacity: "0" });
  await dom.wait(2100);
  expect(digits.style.opacity).toBe("1");
  expect(digits.style.left).not.toBe(before.left);
  expect(digits.style.top).not.toBe(before.top);
});

test("over a night no part of the screen is under the clock for long", () => {
  // Digits of a 1920x1080 and a 1080x1920 screen in the room NightClock leaves them, 10.5 hours from any start.
  const steps = (10.5 * 3600_000) / NIGHT_CLOCK_MS;
  for (const [w, h, dw, dh] of [[1920, 1080, 520, 192], [1080, 1920, 520, 192]]) {
    for (const from of [0, 7_345_678]) {
      const lit = new Map<string, number>();
      let nearest = Infinity;
      for (let i = 0; i < steps; i++) {
        const { x, y } = nightClockSpot(from + i);
        const next = nightClockSpot(from + i + 1);
        nearest = Math.min(nearest, Math.hypot(next.x - x, next.y - y));
        const left = x * (w * 0.92 - dw);
        const top = y * (h * 0.92 - dh);
        for (let cx = Math.ceil(left / 40); cx * 40 < left + dw; cx++)
          for (let cy = Math.ceil(top / 40); cy * 40 < top + dh; cy++) lit.set(`${cx},${cy}`, (lit.get(`${cx},${cy}`) ?? 0) + 1);
      }
      // It stood on the same spot all night before; and it never just shuffles along.
      expect(Math.max(...lit.values()) / steps).toBeLessThan(0.25);
      expect(nearest).toBeGreaterThan(0.4);
    }
  }
});
