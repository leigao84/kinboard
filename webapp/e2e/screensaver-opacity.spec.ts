import { expect, test } from "@playwright/test";
import {
  DEFAULT_SCREENSAVER_SETTINGS,
  SCREENSAVER_OVERLAY_OPACITY_DEFAULT,
  SCREENSAVER_OVERLAY_OPACITY_MAX,
  SCREENSAVER_OVERLAY_OPACITY_MIN,
  screensaverOverlayOpacity,
} from "../src/types/screensaver";

/**
 * Settings -> Screensaver -> Panel opacity: one setting for how solid
 * the screensaver's dark panels are over the photos. Every panel —
 * weather, events, news, energy, a designed layout's boxes —
 * fills with the shared .screensaver-panel class, whose opacity comes
 * from the --screensaver-overlay-opacity variable the screensaver root
 * publishes from the setting.
 * What the panels then look like is in screensaver-panels-ui.spec.ts.
 */

test("the default is 70, and unset or malformed values fall back to it", () => {
  expect(SCREENSAVER_OVERLAY_OPACITY_DEFAULT).toBe(70);
  expect(DEFAULT_SCREENSAVER_SETTINGS.overlayOpacity).toBe(70);
  expect(screensaverOverlayOpacity(undefined)).toBe(70);
  expect(screensaverOverlayOpacity(null)).toBe(70);
  expect(screensaverOverlayOpacity("70")).toBe(70);
  expect(screensaverOverlayOpacity(Number.NaN)).toBe(70);
});

test("stored values are respected, clamped to the slider's range and snapped to its steps", () => {
  expect(screensaverOverlayOpacity(30)).toBe(SCREENSAVER_OVERLAY_OPACITY_MIN);
  expect(screensaverOverlayOpacity(50)).toBe(50);
  expect(screensaverOverlayOpacity(95)).toBe(SCREENSAVER_OVERLAY_OPACITY_MAX);
  expect(screensaverOverlayOpacity(10)).toBe(30);
  expect(screensaverOverlayOpacity(100)).toBe(95);
  expect(screensaverOverlayOpacity(52)).toBe(50);
  expect(screensaverOverlayOpacity(53)).toBe(55);
});
