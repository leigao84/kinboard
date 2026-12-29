import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isOver } from "../src/lib/home-data";
import { builtInHome } from "../src/lib/layouts/built-in";
import { gridFor } from "../src/lib/layouts/grid";
import { homeArea } from "../src/lib/layouts/home-area";
import { homeMin } from "../src/lib/layouts/home-size";
import { rescaleItems } from "../src/lib/layouts/rescale";
import type { HomeLayoutItem, HomeWidgetKey } from "../src/lib/layouts/types";
import { leftOut } from "../src/lib/layouts/usage";
import { collides, validateItems } from "../src/lib/layouts/validate";
import { HOME_WIDGETS, SAVER_WIDGETS } from "../src/lib/layouts/widgets";

/**
 * A designed Home on a screen of another size (#912): it keeps the cards it
 * can by taking height from the boxes that have some to spare, and Settings
 * names what is still left out. With the small rules beside it: when an
 * appointment is over, and a name for every widget the editor offers.
 */

type Size = readonly [number, number];
const area = ([w, h]: Size) => homeArea(w, h);
const grid = (s: Size) => gridFor(area(s).width, area(s).height)!;
const homeOf = (s: Size) => builtInHome(area(s).width, area(s).height);
const redraw = (items: HomeLayoutItem[], from: Size, to: Size) => rescaleItems(items, grid(from), grid(to), "home");

test("a landscape Home keeps all its cards on a tablet of another shape", () => {
  const src = homeOf([1920, 1080]);
  const out = redraw(src, [1920, 1080], [1180, 820]);
  expect(out.dropped).toEqual([]);
  expect(out.items.map((i) => i.id)).toEqual(src.map((i) => i.id));
});

test("a portrait Home keeps all its cards on a slightly shorter screen: the clock gives up the height", () => {
  const src = homeOf([1080, 1920]);
  const out = redraw(src, [1080, 1920], [1080, 1800]);
  expect(out.dropped).toEqual([]);
  const clock = (items: HomeLayoutItem[]) => items.find((i) => i.id === "clock")!.h;
  expect(clock(out.items)).toBeLessThan(clock(src));
});

test("where a screen really has no room, the clock block stays and the lowest cards go", () => {
  const src = homeOf([1080, 1920]);
  const out = redraw(src, [1080, 1920], [800, 1280]);
  expect(out.dropped.sort()).toEqual(["messages", "tasks"]);
});

test("the layout's own size and one with the same rows are drawn exactly as saved", () => {
  for (const [from, to] of [[[1080, 1920], [1080, 1920]], [[1920, 1080], [1920, 1080]], [[1080, 1920], [720, 1280]], [[1920, 1080], [1280, 720]]] as const) {
    const src = homeOf(from);
    expect(redraw(src, from, to)).toEqual({ items: src, dropped: [] });
  }
});

const SIZES: Size[] = [[1920, 1080], [1280, 800], [1366, 768], [1180, 820], [1024, 768], [1080, 1920], [820, 1180], [768, 1024], [800, 1280], [1080, 1800], [600, 1024]];
/** Every pair of the same orientation that is redrawn at all. */
const PAIRS = SIZES.flatMap((from) => SIZES.map((to) => [from, to] as const)).filter(
  ([from, to]) => grid(from).cellRows !== grid(to).cellRows && from[0] > from[1] === to[0] > to[1],
);

/** What is wrong with a Home drawn on another screen: overlaps, boxes off the grid or too low, boxes neither drawn nor listed. */
function faults(src: HomeLayoutItem[], from: Size, to: Size): string[] {
  const { items, dropped } = redraw(src, from, to);
  const found = items.flatMap((i, n) => [
    ...(i.y < 0 || i.y + i.h > grid(to).rows ? [`${i.id} leaves the grid`] : []),
    ...(i.h < homeMin(i.widget, i.text, area(to).width, area(to).height).h ? [`${i.id} is too low`] : []),
    ...items.slice(n + 1).filter((o) => collides(i, o)).map((o) => `${i.id} overlaps ${o.id}`),
  ]);
  const listed = [...items.map((i) => i.id), ...dropped].sort().join();
  return listed === src.map((i) => i.id).sort().join() ? found : [...found, `drawn or listed: ${listed}`];
}

test("on every pair of sizes nothing overlaps, leaves the grid or falls below its height, and every box is drawn or listed", () => {
  for (const [from, to] of PAIRS) expect(faults(homeOf(from), from, to), `${from.join("x")} on ${to.join("x")}`).toEqual([]);
});

test("boxes that only just clear each other do not overlap on a smaller screen", () => {
  const box = (widget: HomeWidgetKey, x: number, y: number, w: number, h: number): HomeLayoutItem => ({ id: widget, widget, x, y, w, h, text: "M" });
  // At three quarters of the rows, the whole-cell edge 24 becomes 20 and the edge 25 becomes 19.
  const src = [
    box("weather", 18, 25, 22, 15), box("todayStrip", 21, 67, 24, 13), box("mealPlan", 3, 41, 35, 24),
    box("messages", 3, 3, 32, 21), box("vehicles", 4, 65, 11, 15), box("greeting", 3, 30, 11, 11),
  ];
  const from: Size = [600, 1024];
  expect(validateItems(src, area(from).width, area(from).height, "home").ok).toBe(true);
  expect(faults(src, from, [768, 1024])).toEqual([]);
});

/** Numbers in [0, 1), the same ones on every run (mulberry32). */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A Home someone could have saved for this size: boxes of any size at any step, as long as the server's check takes them. */
function arbitraryHome(size: Size, random: () => number): HomeLayoutItem[] {
  const { width, height } = area(size);
  const { rows } = grid(size);
  const upTo = (n: number) => Math.floor(random() * (n + 1));
  const items: HomeLayoutItem[] = [];
  const widgets = (Object.keys(HOME_WIDGETS) as HomeWidgetKey[]).map((w) => [random(), w] as const).sort((a, b) => a[0] - b[0]);
  for (const [, widget] of widgets) {
    const min = homeMin(widget, "M", width, height);
    for (let attempt = 0; attempt < 10; attempt++) {
      const w = min.w + upTo(16);
      const h = min.h + upTo(12);
      if (w > 48 || h > rows) continue;
      const one: HomeLayoutItem = { id: widget, widget, x: upTo(48 - w), y: upTo(rows - h), w, h, text: "M" };
      if (items.some((o) => collides(o, one))) continue;
      items.push(one);
      break;
    }
  }
  return items;
}

test("no layout a family could have saved is drawn with boxes on top of each other", () => {
  const random = seeded(912);
  const wrong: string[] = [];
  for (const [from, to] of PAIRS) {
    for (let n = 0; n < 60; n++) {
      const src = arbitraryHome(from, random);
      expect(validateItems(src, area(from).width, area(from).height, "home").ok).toBe(true);
      wrong.push(...faults(src, from, to).map((f) => `${from.join("x")} on ${to.join("x")}, ${n}: ${f}`));
    }
  }
  expect(wrong).toEqual([]);
});

test("Settings names what the screen leaves out of Home, apart from the screensaver", () => {
  const layout = { width: 1080, height: 1920, screensaver: [], home: homeOf([1080, 1920]) };
  expect(leftOut(layout, { width: 800, height: 1280 })!.home.map((i) => i.widget).sort()).toEqual(["messages", "tasks"]);
  expect(leftOut(layout, { width: 1080, height: 1920 })).toEqual({ screensaver: [], home: [] });
  // A phone draws no layout at all.
  expect(leftOut(layout, { width: 390, height: 844 })).toBeNull();
});

test("an appointment is over at its end, an all-day one not on its day", () => {
  const at = Date.parse("2026-12-20T14:50:00Z");
  expect(isOver({ start_at: "2026-12-20T07:00:00Z", end_at: "2026-12-20T08:00:00Z" }, at)).toBe(true);
  expect(isOver({ start_at: "2026-12-20T14:00:00Z", end_at: "2026-12-20T15:00:00Z" }, at)).toBe(false);
  expect(isOver({ start_at: "2026-12-20T14:00:00Z", end_at: "2026-12-20T14:50:00Z" }, at)).toBe(true);
  expect(isOver({ start_at: "2026-12-20T14:00:00Z", end_at: null }, at)).toBe(true);
  expect(isOver({ start_at: "2026-12-20T00:00:00Z", end_at: "2026-12-20T00:00:00Z", all_day: true }, at)).toBe(false);
});

test("every widget the editor offers has a name in every language", () => {
  for (const lang of ["de", "en", "fr", "zh"]) {
    const editor = JSON.parse(readFileSync(join(__dirname, "..", "messages", `${lang}.json`), "utf8")).settings.layouts.editor;
    expect(Object.keys(HOME_WIDGETS).filter((k) => !editor.homeWidgets[k]), `${lang}, Home`).toEqual([]);
    expect(Object.keys(SAVER_WIDGETS).filter((k) => !editor.widgets[k]), `${lang}, screensaver`).toEqual([]);
  }
});
