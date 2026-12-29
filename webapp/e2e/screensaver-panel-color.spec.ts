import { expect, test } from "@playwright/test";
import {
  DEFAULT_SCREENSAVER_SETTINGS,
  SCREENSAVER_PANEL_ACCENT_RGB,
  SCREENSAVER_PANEL_AMBER_RGB,
  SCREENSAVER_PANEL_COLORS,
  SCREENSAVER_PANEL_RGB,
  SCREENSAVER_PANEL_TEXT_RGB,
  screensaverPanelColor,
  screensaverPanelTextColor,
} from "../src/types/screensaver";

/**
 * Settings -> Screensaver -> Panel colour / Panel text colour: the
 * screensaver's panels (weather, events, news, energy, a
 * designed layout's boxes) take one colour, and the writing on them
 * another. The screensaver root publishes both as CSS variables —
 * --screensaver-panel-rgb for the fill (with the Panel opacity setting)
 * and --screensaver-panel-fg-rgb for the writing, which the panels'
 * .panel-fg* classes read at every strength. Until the family picks a
 * writing colour, it derives from the panel colour: white on the dark
 * panels, black on the light ones.
 * What the panels then look like is in screensaver-panels-ui.spec.ts.
 */

test("the panel colours are the five offered, darkest to lightest, and unset means black", () => {
  expect(SCREENSAVER_PANEL_COLORS).toEqual(["black", "graphite", "grey", "silver", "white"]);
  expect(DEFAULT_SCREENSAVER_SETTINGS.panelColor).toBe("black");
  expect(screensaverPanelColor(undefined)).toBe("black");
  expect(screensaverPanelColor(null)).toBe("black");
  expect(screensaverPanelColor("pink")).toBe("black");
  expect(screensaverPanelColor("")).toBe("black");
  for (const color of SCREENSAVER_PANEL_COLORS) {
    expect(screensaverPanelColor(color)).toBe(color);
    expect(SCREENSAVER_PANEL_RGB[color]).toMatch(/^\d+ \d+ \d+$/);
  }
});

test("the writing colour derives from the panel colour until one is picked, then the pick wins", () => {
  // No stored pick: white writing on the dark panels, black on the light ones.
  expect(screensaverPanelTextColor(undefined, "black")).toBe("white");
  expect(screensaverPanelTextColor(undefined, "graphite")).toBe("white");
  expect(screensaverPanelTextColor(undefined, "grey")).toBe("black");
  expect(screensaverPanelTextColor(undefined, "silver")).toBe("black");
  expect(screensaverPanelTextColor(undefined, "white")).toBe("black");
  // A malformed stored value derives too.
  expect(screensaverPanelTextColor("pink", "silver")).toBe("black");
  expect(screensaverPanelTextColor(null, "black")).toBe("white");
  // An explicit pick is stored and wins, even against the derivation.
  expect(screensaverPanelTextColor("white", "silver")).toBe("white");
  expect(screensaverPanelTextColor("black", "black")).toBe("black");
  // The defaults carry no writing colour at all: it is derived, not a
  // constant, so nothing stored can freeze the wrong one in place.
  expect("panelTextColor" in DEFAULT_SCREENSAVER_SETTINGS).toBe(false);
  expect(SCREENSAVER_PANEL_TEXT_RGB).toEqual({ white: "255 255 255", black: "0 0 0" });
  // The accents come in a light and a deep version, one per writing colour.
  expect(SCREENSAVER_PANEL_ACCENT_RGB.white).not.toBe(SCREENSAVER_PANEL_ACCENT_RGB.black);
  expect(SCREENSAVER_PANEL_AMBER_RGB.white).not.toBe(SCREENSAVER_PANEL_AMBER_RGB.black);
});
