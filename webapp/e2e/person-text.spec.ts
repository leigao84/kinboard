import { test, expect } from "@playwright/test";
import { PERSON_COLORS, personOn, personText } from "../src/lib/person-color";

/**
 * A colour as text: the palette's take the theme's usual amount of black or
 * white, one lighter or darker than those takes more. That it is enough shows
 * in a11y-more-pages.spec.ts, where a yellow subject is on the timetable.
 */
const amount = (hex: string) => /var\((--person-text-amount[\w-]*)\)/.exec(personText(hex))?.[1].replace("--person-text-amount", "");

test("the palette's colours all take the usual amount", () => {
  expect(PERSON_COLORS.filter((c) => amount(c.hex) !== "").map((c) => c.key)).toEqual([]);
});

test("yellow and lime go further on a light card, white and lemon furthest, navy on a dark one", () => {
  for (const hex of ["#F2C94C", "#84cc16", "#22c55e", "f59e0b", "#fc3"]) expect(amount(hex), hex).toBe("-light");
  for (const hex of ["#ffffff", "#FFFF00"]) expect(amount(hex), hex).toBe("-lightest");
  for (const hex of ["#1e3a8a", "#000"]) expect(amount(hex), hex).toBe("-dark");
});

test("what is no hex colour is mixed as before", () => {
  expect(personText("hsl(var(--primary))")).toBe("color-mix(in srgb, hsl(var(--primary)), var(--person-text-mix) var(--person-text-amount))");
});

test("on a fill of the colour itself the text is black or white, whichever reads", () => {
  expect([personOn("#D98A2B"), personOn("#ffffff"), personOn("#1e3a8a"), personOn("#000")]).toEqual(["#000000", "#000000", "#ffffff", "#ffffff"]);
});
