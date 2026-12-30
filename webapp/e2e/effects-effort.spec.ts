import { expect, test } from "@playwright/test";
import { act, createElement, type FunctionComponent } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { WeatherEffect } from "../src/lib/weather-effects";
import { domRender, type DomRender } from "./helpers/dom-render";
import { freshModules } from "./helpers/fresh-modules";

/**
 * The moving scenes step down on a device whose frames stay late
 * (lib/effects-effort.ts), on synthetic frames: what is a slow device, what
 * is not, what is remembered, and the line in Settings. The scene itself in
 * a browser: effects-effort-ui.spec.ts.
 */
type Effort = typeof import("../src/lib/effects-effort");
let dom: DomRender;
let effort: Effort;
let oldModules: () => void;

/** The module as a page that has just loaded has it. */
function load(): Effort {
  for (const id of Object.keys(require.cache)) if (/effects-effort/.test(id) && !/\/e2e\//.test(id)) delete require.cache[id];
  return (effort = require("../src/lib/effects-effort") as Effort);
}

test.beforeEach(async () => {
  oldModules = freshModules(/effects-effort|weather-effects/);
  dom = await domRender();
  (globalThis as { localStorage?: Storage }).localStorage = dom.window.localStorage;
  dom.window.localStorage.clear();
  load();
});
test.afterEach(async () => {
  await dom.render(null);
  dom.window.localStorage.clear();
  dom.close();
  oldModules();
});

/** Draws for `seconds`, `gap(i)` ms apart, as the scene does; returns the time after. */
function play(meter: ReturnType<Effort["frameMeter"]>, from: number, seconds: number, gap: (i: number) => number): number {
  let now = from;
  for (let i = 0; now < from + seconds * 1000; i++) {
    now += gap(i);
    meter.drawn(now);
  }
  return now;
}
const begun = (at = 0) => {
  const meter = effort.frameMeter();
  meter.begin(at);
  return meter;
};

test.describe("a device that keeps up is left alone", () => {
  for (const [what, gap] of [
    ["thirty frames a second", () => 33.4],
    ["a screen of 24 Hz", () => 41.7],
    ["a screen of 40 Hz, where every second frame is drawn", () => 50],
    ["a list that loads: one long frame in three", (i: number) => (i % 3 ? 33.4 : 180)],
  ] as const) {
    test(what, () => {
      play(begun(), 0, 180, gap);
      expect(effort.effortLevel()).toBe(0);
      expect(dom.window.localStorage.getItem(effort.EFFECTS_STORAGE_KEY)).toBeNull();
    });
  }

  test("a page that takes ten seconds to load", () => {
    const meter = begun();
    const now = play(meter, 0, 9.5, () => 200);
    play(meter, now, 60, () => 33.4);
    expect(effort.effortLevel()).toBe(0);
  });

  test("slow for ten seconds, again and again, but never for longer", () => {
    const meter = begun();
    let now = 0;
    for (let i = 0; i < 6; i++) {
      now = play(meter, now, 10, () => 80);
      now = play(meter, now, 10, () => 33.4);
    }
    expect(effort.effortLevel()).toBe(0);
  });

  test("a screen that is switched off: one frame a second", () => {
    play(begun(), 0, 600, () => 1000);
    expect(effort.effortLevel()).toBe(0);
  });
});

test("one that stays late goes down one step at a time, and stops at a still picture", () => {
  const meter = begun();
  // Loading (10 s) and three findings of 5 s.
  let now = play(meter, 0, 24, () => 70);
  expect(effort.effortLevel()).toBe(0);
  now = play(meter, now, 3, () => 70);
  expect(effort.effortLevel()).toBe(1);
  // Each step gets its chance: the next needs findings of its own.
  now = play(meter, now, 14, () => 70);
  expect(effort.effortLevel()).toBe(1);
  now = play(meter, now, 6, () => 70);
  expect(effort.effortLevel()).toBe(2);
  // Fifteen pictures a second are what step 2 asks for.
  now = play(meter, now, 60, () => 70);
  expect(effort.effortLevel()).toBe(2);
  now = play(meter, now, 20, () => 140);
  expect(effort.effortLevel()).toBe(3);
  play(meter, now, 60, () => 500);
  expect(effort.effortLevel()).toBe(3);
});

test("after the first step, one that wavers between 50 and 67 ms goes on to the second: an even 15 instead of an uneven 17", () => {
  const meter = begun();
  const now = play(meter, 0, 26, () => 66.7);
  expect(effort.effortLevel()).toBe(1);
  // Which of the two is the typical one changes from one finding to the next.
  play(meter, now, 40, (i) => (Math.floor(i / 87) % 2 ? 50 : 66.7));
  expect(effort.effortLevel()).toBe(2);
});

test("one so slow that it stops for a second now and then goes down all the same", () => {
  play(begun(), 0, 70, (i) => (i % 8 ? 110 : 1500));
  expect(effort.effortLevel()).toBeGreaterThan(0);
});

test("two scenes on one page are one step, not two", () => {
  const [weather, creatures] = [begun(), begun()];
  let now = 0;
  while (effort.effortLevel() === 0 && now < 60_000) {
    now += 70;
    weather.drawn(now);
    creatures.drawn(now + 1);
  }
  expect(now).toBeLessThan(30_000);
  for (let i = 0; i < 20; i++) {
    now += 70;
    weather.drawn(now);
    creatures.drawn(now + 1);
  }
  expect(effort.effortLevel()).toBe(1);
});

test("the device remembers its step; full effects chosen by the family stay, however slow it is", () => {
  play(begun(), 0, 30, () => 70);
  expect(load().effortLevel()).toBe(1);
  effort.chooseFullEffects();
  expect(load().effectsState()).toEqual({ level: 0, full: true });
  play(begun(), 0, 120, () => 200);
  expect(effort.effortLevel()).toBe(0);
  effort.chooseMeasuredEffects();
  expect(load().effectsState()).toEqual({ level: 0, full: false });
  play(begun(), 0, 30, () => 70);
  expect(effort.effortLevel()).toBe(1);
  dom.window.localStorage.setItem(effort.EFFECTS_STORAGE_KEY, "nonsense");
  expect(load().effectsState()).toEqual({ level: 0, full: false });
});

test("half of a visitor's parts, and never none", () => {
  const { fewerParts } = require("../src/lib/festivals/visitors") as typeof import("../src/lib/festivals/visitors");
  const spec = (more: object) => fewerParts(more as never) as unknown as Record<string, unknown>;
  expect(spec({ archetype: "drift", count: 24 }).count).toBe(12);
  expect(spec({ archetype: "rise", count: 1 }).count).toBe(1);
  expect(spec({ archetype: "fireworks", shells: 5 }).sparks).toBe(18);
  expect(spec({ archetype: "fly", size: 3 })).toEqual({ archetype: "fly", size: 3 });
});

test("Settings says so on that device, and has the way back; nothing on one that keeps up or stands still by choice", async () => {
  const { EffectsEffortNote } = require("../src/components/settings/effects-effort-note") as typeof import("../src/components/settings/effects-effort-note");
  const show = () =>
    dom.render(createElement(NextIntlClientProvider, { locale: "de", messages: require("../messages/de.json"), timeZone: "Europe/Berlin" } as never, createElement(EffectsEffortNote)));
  const text = () => dom.document.body.textContent ?? "";
  const press = async () => {
    await act(async () => dom.document.querySelector("button")!.click());
  };
  await show();
  expect(text()).toBe("");
  await act(async () => void play(begun(), 0, 30, () => 70));
  expect(text()).toContain("weniger Flocken");
  await press();
  expect(text()).toContain("immer die vollen Effekte");
  expect(effort.effectsState().full).toBe(true);
  await press();
  expect(text()).toBe("");
  await act(async () => {
    play(begun(), 0, 30, () => 70);
    dom.window.localStorage.setItem("tiedenwerk_motion", "reduced");
    dom.window.dispatchEvent(new dom.window.CustomEvent("tiedenwerk:motion-change"));
  });
  expect(text()).toBe("");
});

test("a scene that runs gets its flakes back with full effects, and none of them appears or goes at once", async () => {
  /** How strongly each flake of the last picture was drawn. */
  let flakes: number[] = [];
  const contextOf = (canvas: HTMLCanvasElement) => {
    const known: Record<string, unknown> = {
      globalAlpha: 1,
      clearRect: () => canvas.dataset.testid === "weather-effects-motion" && (flakes = []),
      drawImage: () => canvas.dataset.testid === "weather-effects-motion" && flakes.push(known.globalAlpha as number),
      createRadialGradient: () => ({ addColorStop() {} }),
      createLinearGradient: () => ({ addColorStop() {} }),
    };
    return new Proxy(known, { get: (all, name: string) => all[name] ?? (() => {}) });
  };
  const contexts = new WeakMap<HTMLCanvasElement, unknown>();
  dom.window.HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    if (!contexts.has(this)) contexts.set(this, contextOf(this));
    return contexts.get(this);
  } as never;
  dom.window.localStorage.setItem(effort.EFFECTS_STORAGE_KEY, "1");
  load();
  const { WeatherEffects } = require("../src/components/weather-effects") as typeof import("../src/components/weather-effects");
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  const scene = createElement(WeatherEffects as FunctionComponent<{ preview: WeatherEffect[] }>, { preview: ["snow"] });
  await dom.render(
    createElement(QueryClientProvider, { client }, createElement(NextIntlClientProvider, { locale: "de", messages: {}, timeZone: "Europe/Berlin" } as never, scene)),
  );
  await dom.wait(200);
  const few = flakes.length;
  expect(few).toBeGreaterThan(20);

  await act(async () => effort.chooseFullEffects());
  await dom.wait(100);
  // Twice as many, the new ones still faint (a flake is drawn at 0.25 at least).
  expect(flakes.length).toBeGreaterThanOrEqual(few * 2 - 2);
  expect(flakes.filter((alpha) => alpha < 0.2).length).toBeGreaterThanOrEqual(few - 2);
  const settled = async (done: () => boolean) => {
    // A busy machine draws fewer pictures, and the scene's clock runs slower then.
    for (let i = 0; i < 50 && !done(); i++) await dom.wait(100);
  };
  await dom.wait(1_500);
  await settled(() => flakes.every((alpha) => alpha >= 0.2));
  expect(flakes.filter((alpha) => alpha < 0.2)).toEqual([]);
  const all = flakes.length;

  // Down a step and back before the flakes have gone: as many as before in the end, not more.
  await act(async () => {
    dom.window.localStorage.setItem(effort.EFFECTS_STORAGE_KEY, "1");
    dom.window.dispatchEvent(new dom.window.StorageEvent("storage", { key: effort.EFFECTS_STORAGE_KEY }));
  });
  await dom.wait(500);
  await act(async () => effort.chooseFullEffects());
  await dom.wait(1_500);
  await settled(() => flakes.length === all);
  expect(flakes).toHaveLength(all);
  // Down for good: half of them, once the others have faded.
  await act(async () => {
    dom.window.localStorage.setItem(effort.EFFECTS_STORAGE_KEY, "1");
    dom.window.dispatchEvent(new dom.window.StorageEvent("storage", { key: effort.EFFECTS_STORAGE_KEY }));
  });
  await dom.wait(1_500);
  await settled(() => flakes.length === all / 2);
  expect(flakes).toHaveLength(all / 2);
  client.clear();
});
