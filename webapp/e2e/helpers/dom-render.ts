import { JSDOM } from "jsdom";
import { act, Fragment, type ReactNode } from "react";
import * as reactJsx from "react/jsx-runtime";

/**
 * A component rendered into a jsdom document from a unit spec, for behaviour
 * that only shows across renders: a state that follows a prop, a timer, a
 * typed value. No browser and no server; React's own client renderer, with
 * every step inside act() so effects and timers have settled before a check.
 *
 * jsdom's window is put on the global object for the spec and taken off again
 * by close(), so other specs sharing the worker never see it.
 *
 * Playwright compiles the app's .tsx files with its own JSX runtime (made for
 * its component testing), whose elements React cannot render; a file with
 * `@jsxImportSource react` is spared, which is how the creature specs render
 * to markup. Here the whole tree of a component has to render, so for the
 * same span that runtime's functions are pointed at React's own: the compiled
 * files look them up on each call.
 */
export interface DomRender {
  window: Window & typeof globalThis;
  document: Document;
  render(node: ReactNode): Promise<void>;
  /** Types `text` as the field's whole new value, the way a change event reaches React. */
  type(input: HTMLInputElement, text: string): Promise<void>;
  /** Lets `ms` of real time pass, inside act(). */
  wait(ms: number): Promise<void>;
  close(): void;
}

const GLOBALS = [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "HTMLInputElement",
  "Element",
  "Node",
  "Event",
  "MouseEvent",
  "KeyboardEvent",
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "matchMedia",
  "ResizeObserver",
  "IntersectionObserver",
  "IS_REACT_ACT_ENVIRONMENT",
] as const;

class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

export async function domRender(): Promise<DomRender> {
  const jsdom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  const win = jsdom.window as unknown as Window & typeof globalThis;
  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const values: Record<string, unknown> = {
    window: win,
    document: win.document,
    navigator: win.navigator,
    HTMLElement: win.HTMLElement,
    HTMLInputElement: win.HTMLInputElement,
    Element: win.Element,
    Node: win.Node,
    Event: win.Event,
    MouseEvent: win.MouseEvent,
    KeyboardEvent: win.KeyboardEvent,
    getComputedStyle: win.getComputedStyle.bind(win),
    requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
    matchMedia: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }),
    ResizeObserver: NoopObserver,
    IntersectionObserver: NoopObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const key of GLOBALS) {
    saved.set(key, Object.getOwnPropertyDescriptor(g, key));
    Object.defineProperty(g, key, { value: values[key], configurable: true, writable: true });
  }
  win.matchMedia = values.matchMedia as typeof win.matchMedia;

  const pwJsx = require("playwright/jsx-runtime") as Record<string, unknown>;
  const pwSaved = { ...pwJsx };
  Object.assign(pwJsx, { jsx: reactJsx.jsx, jsxs: reactJsx.jsxs, Fragment });

  // Loaded only now: React's client decides at load time which DOM events the
  // document supports, and before domRender() there was no document.
  const { createRoot } = require("react-dom/client") as typeof import("react-dom/client");
  const root = createRoot(win.document.getElementById("root")!);
  const valueSetter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!;

  return {
    window: win,
    document: win.document,
    render: (node) => act(async () => root.render(node)),
    type: (input, text) =>
      act(async () => {
        valueSetter.call(input, text);
        input.dispatchEvent(new win.Event("input", { bubbles: true }));
      }),
    wait: (ms) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms))),
    close() {
      act(() => root.unmount());
      jsdom.window.close();
      Object.assign(pwJsx, pwSaved);
      for (const key of GLOBALS) {
        const before = saved.get(key);
        if (before) Object.defineProperty(g, key, before);
        else delete g[key];
      }
    },
  };
}
