import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import en from "../messages/en.json";
import { domRender, type DomRender } from "./helpers/dom-render";

/**
 * Minesweeper by keyboard and screen reader: every square says where it is
 * and what it shows, one Tab stop with arrow keys inside, Enter or Space
 * reveals, F flags, and the focus stays where it was after a move. Rendered
 * for real in jsdom. A tap must still count once, though a click follows it.
 */

test.describe("minesweeper", () => {
  let dom: DomRender;

  test.beforeEach(async () => {
    dom = await domRender();
    const { MinesweeperGame } = require("../src/plugins/games/minesweeper/MinesweeperGame") as typeof import("../src/plugins/games/minesweeper/MinesweeperGame");
    const intl = { locale: "en", messages: en, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>;
    await dom.render(createElement(NextIntlClientProvider, intl, createElement(MinesweeperGame)));
  });
  test.afterEach(() => dom.close());

  const cells = () => [...dom.document.querySelectorAll<HTMLButtonElement>("#board button")];
  const label = (i: number) => cells()[i].getAttribute("aria-label");
  const fire = (el: Element, event: Event) => act(async () => void el.dispatchEvent(event));
  const key = (k: string) => fire(dom.document.activeElement!, new dom.window.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  /** What the browser sends for Enter or Space on a button. */
  const enter = async () => {
    await key("Enter");
    await act(async () => (dom.document.activeElement as HTMLElement).click());
  };
  const tap = async (i: number) => {
    const el = cells()[i];
    for (const type of ["pointerdown", "pointerup", "click"]) await fire(el, new dom.window.MouseEvent(type, { bubbles: true }));
  };

  test("every square has its place and state in words", () => {
    expect(cells()).toHaveLength(81);
    expect(label(0)).toBe("Row 1, column 1: covered");
    expect(label(80)).toBe("Row 9, column 9: covered");
  });

  test("one Tab stop, and the arrow keys move inside the board", async () => {
    const stops = () => cells().flatMap((c, i) => (c.tabIndex === 0 ? [i] : []));
    expect(stops()).toEqual([0]);
    cells()[0].focus();
    await key("ArrowLeft");
    await key("ArrowUp");
    expect(dom.document.activeElement).toBe(cells()[0]);
    await key("ArrowRight");
    await key("ArrowDown");
    expect(dom.document.activeElement).toBe(cells()[10]);
    expect(stops()).toEqual([10]);
  });

  test("F flags, Enter reveals, and the focus stays on the square", async () => {
    cells()[40].focus();
    const square = dom.document.activeElement;
    await key("f");
    expect(label(40)).toBe("Row 5, column 5: flag");
    await enter();
    expect(label(40), "a flag protects its square").toBe("Row 5, column 5: flag");
    await key("f");
    await enter();
    // The first square opened never touches a mine.
    expect(label(40)).toBe("Row 5, column 5: empty");
    expect(cells().some((_, i) => /: \d mines? nearby$/.test(label(i)!))).toBe(true);
    expect(dom.document.activeElement).toBe(square);
    expect(cells()[40]).toBe(square);
  });

  test("a tap in flag mode sets one flag, not a flag and its removal", async () => {
    await act(async () => dom.document.querySelector<HTMLButtonElement>("#flagMode")!.click());
    await tap(3);
    expect(label(3)).toBe("Row 1, column 4: flag");
    await tap(3);
    expect(label(3)).toBe("Row 1, column 4: covered");
  });
});
