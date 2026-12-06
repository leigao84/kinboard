"use client";

import { useSyncExternalStore } from "react";

/** Tells React to read again; returns the unsubscribe. */
export type Subscribe = (onChange: () => void) => () => void;

/** For a value nothing announces: it is read again on every render instead. */
export const noSubscribe: Subscribe = () => () => {};

/**
 * A subscription to window events: a CustomEvent this tab sends after it
 * writes, `storage` for other tabs, and so on. Build it once at module scope,
 * so React does not resubscribe on every render.
 */
export function windowEvents(...names: string[]): Subscribe {
  return (onChange) => {
    for (const name of names) window.addEventListener(name, onChange);
    return () => {
      for (const name of names) window.removeEventListener(name, onChange);
    };
  };
}

/** A media query's changes, for a value that reads `window.matchMedia(query)`. */
export function mediaQueryChanges(query: string): Subscribe {
  return (onChange) => {
    let list: MediaQueryList | null = null;
    try {
      list = window.matchMedia(query);
      list.addEventListener("change", onChange);
    } catch {
      list = null;
    }
    return () => list?.removeEventListener("change", onChange);
  };
}

/**
 * A value only the browser knows (localStorage, sessionStorage, `window`, a
 * media query, the desktop bridge), read during render.
 *
 * The server's render and hydration get `serverValue`, so the HTML and the
 * first client render agree; React then renders once more with `read()`. A
 * component mounted later, by a client-side navigation, gets `read()` on its
 * first render and never shows the server's value at all. This replaces the
 * `useState(serverValue)` plus `useEffect(() => setValue(read()), [])` pair,
 * which rendered every such component twice and could not follow changes.
 *
 * `read` is called on every render and must return the same value (Object.is)
 * while nothing changed: a primitive, or an object it caches. `subscribe` says
 * when the value may have changed without a render (another tab's write, a
 * media query); without one it is still read again whenever the component
 * renders, so a value that depends on a prop follows the prop.
 */
export function useBrowserValue<T>(read: () => T, serverValue: T, subscribe: Subscribe = noSubscribe): T {
  return useSyncExternalStore(subscribe, read, () => serverValue);
}

const yes = () => true;
const no = () => false;

/**
 * False during the server's render and hydration, true from then on: for
 * markup that must match the server's first and may then use the browser's
 * values. True at once for a component mounted after hydration.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(noSubscribe, yes, no);
}
