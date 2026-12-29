import { test, expect } from "@playwright/test";
import { act, createElement, useState } from "react";
import type { NoteStroke } from "../src/lib/note";
import { domRender, type DomRender } from "./helpers/dom-render";

/**
 * One pointer draws at a time on the note's drawing surface. A second finger
 * or a palm used to replace the stroke in progress, and points from every
 * finger on the glass went into one zigzag line.
 */
test.describe.configure({ mode: "serial" });

let dom: DomRender;
let strokes: NoteStroke[] = [];

test.beforeEach(async () => {
  dom = await domRender();
  strokes = [];
  const proto = dom.window.HTMLCanvasElement.prototype as unknown as Record<string, unknown>;
  proto.getContext = () => null;
  proto.setPointerCapture = () => {};
  // Half the note's own 1920 × 1200, so a pixel here is two units there.
  proto.getBoundingClientRect = () => ({ left: 0, top: 0, width: 960, height: 600 });
  const { NoteCanvas } = require("../src/components/note-canvas") as typeof import("../src/components/note-canvas");
  await dom.render(
    createElement(function Sheet() {
      const [drawn, setDrawn] = useState<NoteStroke[]>([]);
      return createElement(NoteCanvas, {
        strokes: drawn,
        onStrokesChange: (next: NoteStroke[]) => {
          strokes = next;
          setDrawn(next);
        },
        color: "#000", brushSize: 8, erasing: false, undoSignal: 0, clearSignal: 0,
      });
    }),
  );
});
test.afterEach(() => dom.close());

async function pointer(kind: "down" | "move" | "up" | "cancel", pointerId: number, x: number, y: number, pointerType = "touch") {
  await act(async () => {
    const event = new dom.window.MouseEvent(`pointer${kind}`, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(event, { pointerId: { value: pointerId }, pointerType: { value: pointerType } });
    dom.document.querySelector("canvas")!.dispatchEvent(event);
  });
}
const drawn = () => strokes.map((s) => s.points.map((p) => [p.x, p.y]));

test("a second finger neither ends the line nor bends it", async () => {
  await pointer("down", 1, 100, 100);
  await pointer("move", 1, 200, 100);
  await pointer("down", 2, 600, 500);
  await pointer("move", 2, 620, 500);
  await pointer("up", 2, 620, 500);
  await pointer("move", 1, 300, 100);
  await pointer("up", 1, 300, 100);
  expect(drawn()).toEqual([[[200, 200], [400, 200], [600, 200]]]);
  // And the next line starts as ever.
  await pointer("down", 3, 10, 10);
  await pointer("move", 3, 50, 10);
  await pointer("up", 3, 50, 10);
  expect(drawn()).toHaveLength(2);
});

test("a hand that rests on the sheet first does not keep a finger from writing", async () => {
  await pointer("down", 1, 600, 500);
  await pointer("move", 1, 604, 502);
  await pointer("down", 2, 100, 100);
  await pointer("move", 1, 606, 503);
  await pointer("move", 2, 200, 100);
  await pointer("up", 1, 606, 503);
  await pointer("up", 2, 200, 100);
  expect(drawn()).toEqual([[[200, 200], [400, 200]]]);
});

test("a pen writes over a hand that is moving, and no touch interrupts the pen", async () => {
  await pointer("down", 1, 600, 500);
  await pointer("move", 1, 700, 550);
  await pointer("down", 7, 100, 100, "pen");
  await pointer("down", 2, 300, 300);
  await pointer("move", 7, 200, 100, "pen");
  await pointer("cancel", 1, 700, 550);
  await pointer("up", 7, 200, 100, "pen");
  expect(drawn()).toEqual([[[200, 200], [400, 200]]]);
});
