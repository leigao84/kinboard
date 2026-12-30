import { test, expect } from "@playwright/test";
import { musicPlace, type SaverRoom } from "../src/lib/screensaver-music-place";

/*
  Where what plays stands on the built-in screensaver, and which block gives way
  to it. How that looks in a browser: idle-music-ui.spec.ts.
*/

const tall = (width: number, height: number, more: Partial<SaverRoom> = {}): SaverRoom => ({
  wide: false,
  area: { left: 48, top: 0, width: width - 96, height: height - 48 },
  clock: { width: 384, height: 180 },
  events: { width: 384, least: 108 },
  weather: null,
  column: { left: 48, top: 48, width: 400, news: true, blocks: [] },
  gap: 24,
  screenHeight: height,
  ...more,
});
const column = (...blocks: number[]) => ({ left: 48, top: 48, width: 400, news: true, blocks });

test("beside the events where both fit, in their stack where they do not", () => {
  expect(musicPlace(tall(1080, 1920))).toMatchObject({ how: "free", left: 558, width: 474, bottom: 204 });
  expect(musicPlace(tall(800, 1280))).toMatchObject({ how: "free", left: 456, width: 296 });
  expect(musicPlace(tall(768, 1024))).toMatchObject({ how: "flow", left: 48, width: 474 });
});

test("in the stack the block under the news keeps its place", () => {
  const place = musicPlace(tall(768, 1024, { column: column(170) }))!;
  expect(place.top).toBeGreaterThanOrEqual(48 + 170);
  // The clock's foot, less all that stands under that line.
  expect(976 - 180 - 24 - place.height - 24 - 108).toBeGreaterThanOrEqual(place.top!);
});

test("a shorter block leaves the card as large as the tallest one that fits", () => {
  const place = (...blocks: number[]) => musicPlace(tall(390, 900, { clock: { width: 294, height: 150 }, column: column(...blocks) }));
  expect(place(150, 60)).toEqual(place(150));
  // One that leaves no room for the smallest card gives way, and does not count.
  expect(place(60, 700)).toEqual(place(60));
});

test("on a low landscape screen it goes down beside the clock, and nowhere where nothing is free", () => {
  const weather = { left: 366, top: 48, width: 386, height: 124 };
  const low = tall(800, 480, { clock: { width: 250, height: 108 }, weather });
  expect(musicPlace(low)).toMatchObject({ how: "free", left: 456, bottom: 0, height: 432 - 196 });
  // Not where the clock's own line reaches under it.
  expect(musicPlace({ ...low, clock: { width: 600, height: 108 } })).toBeNull();
});

test("between the clock and the events, and clear of a block that hangs so far down", () => {
  const wide = (blocks: number[], width = 1024, height = 600): SaverRoom => ({
    ...tall(width, height, { column: column(...blocks), weather: { left: width - 434, top: 48, width: 386, height: 124 } }),
    wide: true, clock: { width: 330, height: 170 }, events: { width: 384, least: 0 },
  });
  // Too narrow between them: above the clock.
  expect(musicPlace(wide([]))).toMatchObject({ left: 48, bottom: 194 });
  expect(musicPlace(wide([110]))!.height).toBe(552 - 194 - 48 - 110 - 24);
  const between = musicPlace(wide([300], 1280, 800))!;
  expect(between).toMatchObject({ bottom: 0, left: 402 });
  expect(752 - between.height).toBeGreaterThanOrEqual(48 + 300);
});
