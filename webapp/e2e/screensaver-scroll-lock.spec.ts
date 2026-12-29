import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

/**
 * The screensaver is a fixed overlay, but the document behind it stays
 * scrollable. The body scrollbar is only suppressed for devices flagged
 * as kiosks (globals.css gates that rule on `html[data-kiosk]`), so on
 * any other device the page's scrollbar painted over the photos at the
 * right edge of the saver, and the page could scroll underneath it.
 *
 * The document carries `data-screensaver` while the saver is shown (the same
 * attribute the nav-hiding rule and the home-creature/weather gates read;
 * shell-extras.spec.ts), and globals.css scroll-locks it under that
 * attribute, which is checked here.
 */

const css = readFileSync("src/app/globals.css", "utf8");

test("the document is scroll-locked while the screensaver is up", () => {
  expect(css).toMatch(
    /html\[data-screensaver\],\s*html\[data-screensaver\] body \{\s*overflow: hidden !important;\s*\}/
  );
});

test("the scroll lock is scoped to the screensaver, not global", () => {
  // The only overflow lock in the stylesheet hangs off data-screensaver;
  // a bare `html { overflow: hidden }` would break every page's scroll.
  expect(css).not.toMatch(/(^|\n)html \{\s*overflow: hidden/);
  expect(css).not.toMatch(/(^|\n)body \{\s*overflow: hidden/);
});
