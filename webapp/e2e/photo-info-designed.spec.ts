import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

/**
 * The photo-information line on a designed screensaver: a widget of
 * its own, composed from the same facts and the same function as the
 * built-in's line and governed by the same switch. Until the family
 * places the widget, the built-in overlay keeps printing the line on
 * a designed screen, so no screen loses it the day it updates; once
 * the widget is placed, the overlay steps aside and keeps only the
 * Unsplash credit, the credit being a condition of using those
 * photos rather than a piece of the layout.
 */

const read = (path: string) => readFileSync(path, "utf8");
const WIDGET = "src/components/layouts/saver-widgets/photo-info.tsx";

test("the widget composes the same sentence from the current photo's facts", () => {
  const src = read(WIDGET);
  // The same pure composition and the same wording as the built-in's line.
  expect(src).toContain("composePhotoInfoLine");
  expect(src).toContain('ts("photoTakenOnIn"');
  expect(src).toContain('ts("photoTakenOn"');
  // The showing photo's own facts, from the data every widget reads —
  // the screensaver's photo cache, keyed by photo (#722) — never a
  // list indexed by position, and never a fetch of its own.
  expect(src).toContain("currentPhotoMetadata");
  expect(src).toContain("currentPhotoDateLabel");
  expect(src).not.toContain("photoUrls[");
  expect(src).not.toContain("fetch(");
});

test("the switch governs the widget as it governs the built-in's line", () => {
  const src = read(WIDGET);
  expect(src).toContain("settings.showPhotoInfo ?? true");
  expect(src).toContain('if (!showPhotoInfo) return editing ? <NotSetUp text={t("notSetUp.photoInfo")} /> : null;');
  // A photo with nothing to say gets no line, as on the built-in; in
  // the designer the empty box says why instead.
  expect(src).toContain("if (!text) return editing ? <NotSetUp");
});

test("on a designed screensaver the overlay keeps the line until the widget is placed", () => {
  const saver = read("src/components/screensaver.tsx");
  // The layout's own items decide. No photoInfo widget among them:
  // the overlay keeps the line, so a designed screen loses nothing
  // the day it updates...
  expect(saver).toContain('designed?.items.some((item) => item.widget === "photoInfo")');
  // ...and with the widget placed, the overlay's line is empty and
  // only the credit remains there.
  expect(saver).toContain("const overlayPhotoInfo = designed && layoutHasPhotoInfo ? [] : photoInfo;");
  expect(saver).toContain("overlayPhotoInfo.join(");
  expect(saver).toContain('data-testid="screensaver-photo-info"');
  // The overlay is the one place the line is printed outside a widget:
  // night, an early return of the clock alone, never reaches it.
  expect(saver.match(/screensaver-photo-info/g)).toHaveLength(1);
});

test("the widget is in the catalogue, named and hinted in every language", () => {
  expect(read("src/lib/layouts/widgets.ts")).toContain('photoInfo: spec("value"');
  expect(read("src/components/layouts/saver-widgets/index.ts")).toContain("photoInfo: PhotoInfoWidget");
  for (const locale of ["de", "en", "fr", "zh"]) {
    const messages = JSON.parse(read(`messages/${locale}.json`));
    expect(messages.settings.layouts.editor.widgets.photoInfo, locale).toBeTruthy();
    expect(messages.components.layouts.notSetUp.photoInfo, locale).toBeTruthy();
  }
});
