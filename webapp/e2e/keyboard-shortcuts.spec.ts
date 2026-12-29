import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentProps, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import en from "../messages/en.json";
import { domRender, type DomRender } from "./helpers/dom-render";

/**
 * Alt + a letter goes to a page, on a Mac too: Option types a special
 * character there (Option+T is "†", Option+E a dead key), so the letter comes
 * from the key's position. Rendered for real in jsdom, with the key events a
 * browser sends.
 */

type Hooks = typeof import("../src/hooks/use-keyboard-shortcuts");

test.describe("keyboard shortcuts", () => {
  let dom: DomRender;
  let hooks: Hooks;
  let went: string[];

  test.beforeEach(async () => {
    went = [];
    dom = await domRender();
    hooks = require("../src/hooks/use-keyboard-shortcuts") as Hooks;
  });
  test.afterEach(() => dom.close());

  async function mount(Component: () => ReactNode) {
    const router = { back() {}, forward() {}, refresh() {}, push: (to: string) => went.push(to), replace() {}, prefetch() {}, hmrRefresh() {} };
    const intl = { locale: "en", messages: en, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>;
    await dom.render(
      createElement(AppRouterContext.Provider, { value: router as never }, createElement(NextIntlClientProvider, intl, createElement(Component))),
    );
  }

  const Listening = () => {
    hooks.useKeyboardShortcuts();
    return null;
  };
  const press = (init: KeyboardEventInit) =>
    act(async () => void dom.document.body.dispatchEvent(new dom.window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })));

  test("Option on a Mac reaches all six pages, whatever character it types", async () => {
    await mount(Listening);
    for (const [key, code] of [["˙", "KeyH"], ["ç", "KeyC"], ["†", "KeyT"], ["Dead", "KeyE"], ["∫", "KeyB"], ["ß", "KeyS"]]) {
      await press({ key, code, altKey: true });
    }
    expect(went).toEqual(["/", "/calendar", "/todos", "/shopping", "/birthdays", "/settings"]);
  });

  test("Alt elsewhere follows the letter on the key, not its position", async () => {
    await mount(Listening);
    await press({ key: "h", code: "KeyJ", altKey: true }); // Dvorak's H
    await press({ key: "d", code: "KeyH", altKey: true }); // and what sits on QWERTY's
    expect(went).toEqual(["/"]);
  });

  test("a letter alone, or with Cmd as well, is left to the page and the browser", async () => {
    await mount(Listening);
    await press({ key: "t", code: "KeyT" });
    await press({ key: "†", code: "KeyT", altKey: true, metaKey: true });
    await press({ key: "†", code: "KeyT", altKey: true, ctrlKey: true });
    expect(went).toEqual([]);
  });

  for (const [platform, name] of [["MacIntel", "Option"], ["Win32", "Alt"]]) {
    test(`the help says ${name} on ${platform}`, async () => {
      Object.defineProperty(dom.window.navigator, "platform", { value: platform, configurable: true });
      let keys: string[] = [];
      await mount(() => {
        keys = hooks.useShortcutsHelp().shortcuts.map((s) => s.keys);
        return null;
      });
      expect(keys.slice(0, 6)).toEqual(["H", "C", "T", "E", "B", "S"].map((k) => `${name} + ${k}`));
    });
  }
});
