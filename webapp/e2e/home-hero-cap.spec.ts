import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

/**
 * The dashboard hero takes its natural height: `flex: 0 0 auto`, no cap.
 *
 * It must not grow: with `flex-1` the clock block took 47% of a 1920x1080
 * panel and pushed the second widget row off the bottom.
 *
 * It must not be capped or squashed either. A `max-height` in viewport units
 * that fits the wall panel is too low for a desktop browser, which is shorter
 * than the panel it emulates, and the surplus spills out under the widget grid
 * (#231). `min-height: min-content` does not rescue that: WebKit ignores an
 * intrinsic `min-height` against a `max-height` on this flex item. The overlap
 * with both rules in place, by engine:
 *
 *   engine     1280x800   1440x810   1440x900   1920x1080
 *   chromium   -24px      -24px      -24px      -24px
 *   webkit      54px       52px       35px        1px
 *
 * So check a change here in WebKit too: Chromium alone looks right.
 */

const css = readFileSync("src/app/globals.css", "utf8");

/** The `.hero-block` rule inside the landscape media query. */
const heroRule = (() => {
  const m = css.match(/@media \(orientation: landscape\)[^{]*\{\s*\.hero-block\s*\{([^}]*)\}/);
  expect(m, "could not find the .hero-block rule — did the media query move?").toBeTruthy();
  return m![1];
})();

test("the hero cannot grow into the widget grid's space", () => {
  // The rule's reason: a hero that grows pushes the widgets off the screen.
  expect(heroRule, "the hero must not be allowed to absorb spare height").toMatch(
    /flex:\s*0 0 auto/,
  );
});

test("nothing caps the hero's height", () => {
  /*
    A cap is what broke this twice. The hero's content is sized in px and does
    not shrink with the viewport, so any ceiling expressed in vh eventually
    lands underneath it — and the block has `justify-content: center` and no
    overflow rule, so the surplus is painted over by whatever follows.
  */
  expect(
    heroRule,
    "`.hero-block` has a max-height again. Its content is px-sized and the cap " +
      "would be vh-sized, which is the shape of #231 — the Today strip ends up " +
      "underneath the first row of widgets on every desktop browser.",
  ).not.toMatch(/max-height/);
});

test("it does not rely on intrinsic sizing to protect itself", () => {
  /*
    `min-height: min-content` reads like a floor and is one only in Chromium.
    In WebKit it is ignored against a max-height here, so a fix built on it is
    a fix that does not exist on every Mac and iPad in the house.
  */
  expect(
    heroRule,
    "`min-content` sizing does not behave the same in WebKit; the hero must not " +
      "depend on it",
  ).not.toMatch(/min-content/);
});
