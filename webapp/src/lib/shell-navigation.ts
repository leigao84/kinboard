import type { ReactNode } from "react";

/*
  Where the shell finds the navigation bars.

  What the root layout imports is in every page's first load, and Next has no
  way to leave part of it out for one page. The shopping app, joining and the
  setup wizard show no navigation, so the root layout does not import it: the
  pages that do bring it (components/with-navigation.tsx), and the shell, which
  outlives every page change, draws it from here.
*/
let navigation: ReactNode = null;
const listeners = new Set<() => void>();

export function offerNavigation(bars: ReactNode) {
  navigation = bars;
  // Not at once: a page's code may be run while React is drawing.
  queueMicrotask(() => listeners.forEach((listener) => listener()));
}

export function offeredNavigation(): ReactNode {
  return navigation;
}

export function subscribeNavigation(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
