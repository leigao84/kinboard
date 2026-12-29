import { test, expect } from "@playwright/test";
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, environmentManager } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { NextRequest } from "next/server";
import en from "../messages/en.json";
import { GET as weatherGet } from "../src/app/api/weather/route";
import { WEATHER_EXPIRED_MS, WEATHER_OLD_MS, WEATHER_POLL_MS, weatherExpired, weatherOld, weatherPollMs } from "../src/lib/weather-age";
import { upcomingDays } from "../src/lib/weather-today";
import { useFamilyStore } from "../src/stores/family-store";
import { useFloorWeather } from "../src/stores/home-weather";
import type { Family } from "../src/types/database";
import { domRender, type DomRender } from "./helpers/dom-render";
import { stubSessionAnswer, stubSessionCookie, withStubSession } from "./helpers/stub-session";
import { settingRows } from "./helpers/setting-rows";

/**
 * Weather that can no longer be refreshed. Next's data cache answers a failed
 * refresh with the last good copy and status 200, so the screen has to be
 * told how old a reading is; and the two Home styles, the classic card and
 * the designed Home's box, show the same figures from the same answer.
 */

const MIN = 60_000;
const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json", ...headers } });

test.describe("the route", () => {
  withStubSession();
  const CURRENT = {
    dt: 1_700_000_000, main: { temp: 14, feels_like: 13, humidity: 80, temp_min: 9, temp_max: 16 },
    weather: [{ id: 600, main: "Snow", description: "", icon: "13d" }], wind: { speed: 5 }, visibility: 10000,
    sys: { sunrise: 1, sunset: 2 }, name: "Hamburg", timezone: 0,
  };

  async function reading(headers: Record<string, string>) {
    const real = globalThis.fetch;
    const key = process.env.OPENWEATHERMAP_API_KEY;
    process.env.OPENWEATHERMAP_API_KEY = "weather-age-test-key";
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
      stubSessionAnswer(input, init) ?? json(CURRENT, headers)) as typeof fetch;
    try {
      const res = await weatherGet(new NextRequest("https://kb.example.com/api/weather?city=Hamburg&lang=en&units=metric", { headers: { cookie: stubSessionCookie } }));
      return (await res.json()) as { updatedAt: number; ageMs: number };
    } finally {
      globalThis.fetch = real;
      if (key === undefined) delete process.env.OPENWEATHERMAP_API_KEY; else process.env.OPENWEATHERMAP_API_KEY = key;
    }
  }

  test("says when the provider answered: a cached copy keeps the Date it came with", async () => {
    expect((await reading({ date: "Wed, 23 Dec 2026 07:05:00 GMT" })).updatedAt).toBe(Date.UTC(2026, 11, 23, 7, 5));
  });

  test("without a Date header, when the reading was taken", async () => {
    expect((await reading({})).updatedAt).toBe(1_700_000_000_000);
  });

  test("and how old that is by the server's clock, never less than nothing", async () => {
    const { ageMs } = await reading({ date: new Date(Date.now() - 30 * MIN).toUTCString() });
    expect(Math.abs(ageMs - 30 * MIN)).toBeLessThan(10_000);
    expect((await reading({ date: new Date(Date.now() + 5 * MIN).toUTCString() })).ageMs).toBe(0);
  });
});

test("the limits: normal running is never old, an outage is; asked every minute until it is over", () => {
  const now = Date.UTC(2026, 11, 25, 12);
  const at = (ms: number) => ({ updatedAt: now - ms });
  expect(weatherOld(at(21 * MIN), now)).toBe(false);
  expect(weatherOld(at(WEATHER_OLD_MS + 1), now)).toBe(true);
  expect(weatherExpired(at(WEATHER_OLD_MS + 1), now)).toBe(false);
  expect(weatherExpired(at(WEATHER_EXPIRED_MS + 1), now)).toBe(true);
  // A server that does not say, no key, nothing loaded: not old.
  for (const none of [{}, null, undefined]) expect(weatherOld(none, now)).toBe(false);
  expect(weatherPollMs(at(0), now)).toBe(WEATHER_POLL_MS);
  expect(weatherPollMs(at(WEATHER_OLD_MS + 1), now)).toBe(MIN);
});

test("the days ahead are the ones after today, whichever day the forecast starts with", () => {
  const now = new Date("2026-12-25T21:30:00Z");
  const from = (...dates: string[]) => dates.map((date) => ({ date }));
  const dates = (days: { date: string }[]) => days.map((d) => d.date);
  expect(dates(upcomingDays(from("2026-12-25", "2026-12-26", "2026-12-27"), 0, now))).toEqual(["2026-12-26", "2026-12-27"]);
  // Late in the evening today is no longer in it: tomorrow was the one dropped.
  expect(dates(upcomingDays(from("2026-12-26", "2026-12-27"), 0, now))).toEqual(["2026-12-26", "2026-12-27"]);
  // An old copy starts with yesterday.
  expect(dates(upcomingDays(from("2026-12-24", "2026-12-25", "2026-12-26"), 0, now))).toEqual(["2026-12-26"]);
  expect(upcomingDays(undefined, 0, now)).toEqual([]);
});

test.describe("on screen", () => {
  const realFetch = globalThis.fetch;
  let dom: DomRender;
  let client: QueryClient;
  let ageMs: number;
  /** How far this screen's clock is ahead of the server's. */
  let fastBy: number;

  const day = (i: number) => new Date(Date.now() + i * 86_400_000).toISOString().slice(0, 10);
  test.beforeEach(async () => {
    ageMs = 5 * MIN;
    fastBy = 0;
    useFamilyStore.setState({ family: { id: "fam-weather", name: "Test" } as Family });
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/api/weather/forecast")) {
        return json({
          location: "Hamburg", coords: { lat: 53, lon: 10 }, timezone: 0, units: "metric", hourly: [],
          daily: [0, 1, 2].map((i) => ({ date: day(i), dayName: `Day ${i}`, tempMax: 18 + i, tempMin: 3 + i, condition: "Snow", conditionMain: "Snow", conditionIcon: "13d", humidity: 1, windSpeed: 1, precipProbability: 0, rainAmount: 0, snowAmount: 0 })),
        });
      }
      if (url.includes("/api/weather")) {
        return json({
          temp: 14, feelsLike: 13, condition: "Snow", conditionMain: "Snow", conditionIcon: "13d", humidity: 80, windSpeed: 5, location: "Hamburg",
          high: 16, low: 9, visibility: 10, sunrise: "07:41", sunset: "16:22", timezoneOffset: 0, units: "metric", updatedAt: Date.now() - fastBy - ageMs, ageMs,
        });
      }
      const stored: Record<string, unknown> = { weather_location: { type: "city", city: "Hamburg" }, weather_effects: { enabled: true } };
      if (url.includes("/rest/v1/settings")) return json(settingRows(url, (key) => stored[key]));
      return json([]);
    }) as typeof fetch;
    dom = await domRender();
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
  });

  const mount = (...children: ReactNode[]) =>
    dom.render(
      createElement(QueryClientProvider, { client },
        createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC" } as never, ...children)),
    );
  const all = (id: string) => [...dom.document.querySelectorAll(`[data-testid="${id}"]`)].map((e) => e.textContent ?? "");
  const until = async (ready: () => boolean) => {
    for (let i = 0; i < 120 && !ready(); i++) await dom.wait(25);
  };
  const bothHomes = () => {
    const { Weather } = require("../src/components/widgets/weather") as typeof import("../src/components/widgets/weather");
    const { HomeWeatherWidget } = require("../src/components/layouts/home-widgets/weather") as typeof import("../src/components/layouts/home-widgets/weather");
    const props = { item: { id: "w", widget: "weather", x: 0, y: 0, w: 24, h: 14, text: "M" }, box: { width: 500, height: 300 }, editing: false };
    return mount(createElement(Weather, { key: "classic" }), createElement(HomeWeatherWidget, { key: "designed", ...props } as never));
  };

  test("both Homes show the forecast's range for today, and no age while the reading is fresh", async () => {
    await bothHomes();
    await until(() => all("weather-today-range").length === 2);
    const ranges = all("weather-today-range");
    expect(ranges).toHaveLength(2);
    for (const r of ranges) expect(r).toContain("18° / 3°");
    expect(all("weather-stale")).toEqual([]);
  });

  test("both Homes say from when an old reading is, although every request succeeded", async () => {
    ageMs = 50 * MIN;
    await bothHomes();
    await until(() => all("weather-stale").length === 2);
    const marks = all("weather-stale");
    expect(marks).toHaveLength(2);
    for (const m of marks) expect(m).toMatch(/As of .*\d{1,2}:\d{2}/);
  });

  for (const fast of [3 * 60 * MIN, -3 * 60 * MIN]) {
    test(`a screen whose clock is ${fast > 0 ? "ahead" : "behind"} by hours still tells fresh from old`, async () => {
      fastBy = fast;
      await bothHomes();
      await until(() => all("weather-today-range").length === 2);
      expect(all("weather-stale")).toEqual([]);
      ageMs = 50 * MIN;
      await client.refetchQueries({ queryKey: ["weather"] });
      await until(() => all("weather-stale").length === 2);
      expect(all("weather-stale")).toHaveLength(2);
    });
  }

  for (const [label, age, fast, effects] of [["fresh", 5 * MIN, 0, ["snow"]], ["fresh, on a screen hours ahead", 5 * MIN, 3 * 60 * MIN, ["snow"]], ["hours old", 3 * 60 * MIN, 0, []]] as const) {
    test(`snow in a reading that is ${label}: ${effects.length ? "it falls" : "nothing falls"}`, async () => {
      ageMs = age;
      fastBy = fast;
      const { WeatherEffects } = require("../src/components/weather-effects") as typeof import("../src/components/weather-effects");
      await mount(createElement(WeatherEffects));
      await until(() => client.getQueriesData({ queryKey: ["weather"] }).some(([, d]) => d) && useFloorWeather.getState().home.effects.length > 0 === effects.length > 0);
      await dom.wait(100);
      expect(useFloorWeather.getState().home.effects).toEqual([...effects]);
    });
  }
});
