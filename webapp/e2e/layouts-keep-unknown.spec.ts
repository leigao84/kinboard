import { expect, test } from "@playwright/test";
import { keptUnknownItems, unknownWidgetItems } from "../src/lib/layouts/keep-unknown";
import type { LayoutItem } from "../src/lib/layouts/types";

/**
 * What a save keeps of a layout made by a newer version: the boxes whose
 * widget this one does not have. The route is in layouts-api-live.spec.ts.
 */

const box = (over: Partial<LayoutItem<string>>): LayoutItem<string> => ({ id: "a", widget: "clock", x: 0, y: 0, w: 16, h: 8, text: "M", ...over });
const ROWS = 80;
const tides = box({ id: "tides", widget: "tides", x: 24, y: 40 });

test("an unknown box is kept behind what is saved", () => {
  const stored = [box({}), tides];
  expect(unknownWidgetItems(stored, "screensaver", ROWS)).toEqual([tides]);
  expect(keptUnknownItems([box({ x: 4 })], stored, "screensaver", ROWS)).toEqual([tides]);
  // Per face: Home has no news widget, the screensaver does.
  expect(unknownWidgetItems([box({ widget: "news" })], "home", ROWS)).toHaveLength(1);
  expect(unknownWidgetItems([box({ widget: "news" })], "screensaver", ROWS)).toHaveLength(0);
});

test("not when a saved box took its place or its id, and not when the face was cleared", () => {
  expect(keptUnknownItems([box({ x: 20, y: 36 })], [tides], "screensaver", ROWS)).toEqual([]);
  expect(keptUnknownItems([box({ id: "tides" })], [tides], "screensaver", ROWS)).toEqual([]);
  expect(keptUnknownItems([], [tides], "screensaver", ROWS)).toEqual([]);
});

test("a malformed or off-screen box is neither counted nor kept", () => {
  const bad = [null, "x", {}, { ...tides, x: 1.5 }, { ...tides, x: 40 }, { ...tides, y: 76 }, { ...tides, w: 0 }, { ...tides, id: "" }, { ...tides, widget: 3 }];
  expect(unknownWidgetItems(bad, "screensaver", ROWS)).toEqual([]);
  expect(unknownWidgetItems(null, "screensaver", ROWS)).toEqual([]);
});
