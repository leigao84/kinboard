import { test, expect } from "@playwright/test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { useDraft, type Draft } from "../src/hooks/use-draft";

/*
  useDraft (hooks/use-draft.ts) is the settings forms' copy of saved data
  (#713). What it promises: while nobody edits, the copy follows the saved
  value; an edit is kept through any refetch until it is saved (settle) or
  dropped (reset); and a save does not flash the old value back while the
  refetch is still on its way.
*/

const globals = globalThis as unknown as Record<string, unknown>;
const saved: Record<string, unknown> = {};
let root: Root;
let draft: Draft<string>;

/** Hands the hook's result to the test after each render. */
function Probe({ source, expose }: { source: { text: string }; expose: (d: Draft<string>) => void }) {
  const d = useDraft(source, (s) => s.text);
  expose(d);
  return createElement("span", null, d.value);
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const dom = new JSDOM("<!doctype html><body><div id=root></div></body>");
  for (const key of ["window", "document", "navigator", "IS_REACT_ACT_ENVIRONMENT"]) saved[key] = globals[key];
  globals.window = dom.window;
  globals.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = await import("react-dom/client");
  root = createRoot(dom.window.document.getElementById("root")!);
});

test.afterAll(() => {
  act(() => root.unmount());
  for (const [key, value] of Object.entries(saved)) {
    if (key === "navigator") Object.defineProperty(globalThis, "navigator", { value, configurable: true });
    else globals[key] = value;
  }
});

const expose = (d: Draft<string>) => {
  draft = d;
};
const show = (source: { text: string }) => act(() => root.render(createElement(Probe, { source, expose })));
const shown = () => (globals.document as Document).getElementById("root")!.textContent;

test("follows the saved value while nobody edits", () => {
  show({ text: "A" });
  expect(shown()).toBe("A");
  show({ text: "B" });
  expect(shown()).toBe("B");
  expect(draft.dirty).toBe(false);
});

// Query data keeps its identity until a refetch brings something new.
const refetched = { text: "C" };

test("an edit stays when a refetch brings something else", () => {
  act(() => draft.set("typed"));
  expect(shown()).toBe("typed");
  expect(draft.dirty).toBe(true);
  show(refetched);
  expect(shown()).toBe("typed");
  act(() => draft.set((prev) => `${prev}!`));
  expect(shown()).toBe("typed!");
});

test("after a save the form keeps what was saved until the saved value changes", () => {
  act(() => draft.settle());
  expect(draft.dirty).toBe(false);
  // The same source again (the refetch not landed yet): no flash of "C".
  show(refetched);
  expect(shown()).toBe("typed!");
  // The refetch lands with what was stored.
  show({ text: "stored" });
  expect(shown()).toBe("stored");
});

test("reset drops the edit and shows the saved value as it is now", () => {
  act(() => draft.set("half-made"));
  show({ text: "elsewhere" });
  expect(shown()).toBe("half-made");
  act(() => draft.reset());
  expect(shown()).toBe("elsewhere");
  expect(draft.dirty).toBe(false);
});
