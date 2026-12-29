import { expect, test } from "@playwright/test";
import { createElement, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import en from "../messages/en.json";
import { RecipePrintButton } from "../src/components/recipes/recipe-print-button";
import { domRender } from "./helpers/dom-render";

/*
  A wall screen of the desktop app doesn't print (desktop/src-tauri/src/wall.js):
  the print window is a way out to the desktop. A button that does nothing
  would be the result there, so the recipe page leaves it out. A browser, and
  the app in a window, keep it.
*/

for (const [where, isWall, shown] of [
  ["a browser", undefined, 1],
  ["the app in a window", () => false, 1],
  ["the app as a wall screen", () => true, 0],
] as const) {
  test(`the print button in ${where}`, async () => {
    const dom = await domRender();
    try {
      dom.window.__tiedenwerkIsWall = isWall;
      let prints = 0;
      dom.window.print = () => void prints++;
      await dom.render(
        createElement(
          NextIntlClientProvider,
          { locale: "en", messages: en, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>,
          createElement(RecipePrintButton),
        ),
      );
      const buttons = dom.document.querySelectorAll("button");
      expect(buttons).toHaveLength(shown);
      buttons[0]?.click();
      expect(prints).toBe(shown);
    } finally {
      dom.close();
    }
  });
}
