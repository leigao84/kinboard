"use client";

import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * The font size (whole px) `target` has to be drawn at to fit a box of `box`
 * size, or null while it fits at its text size `cap`; never larger than that.
 * Draw it at `size ?? cap`.
 *
 * Unlike useFitToBox it only ever measures at `cap`. Some content does not get
 * smaller with its font (an avatar stays 48px), so a size measured at a size
 * fitted before says little, and one taken while loading stuck. Starts again
 * when the box, `cap` or `deps` change and once the web fonts are in.
 */
export function useShrinkFrom(
  target: RefObject<HTMLElement | null>,
  box: { width: number; height: number },
  cap: number | null,
  deps: unknown[],
): number | null {
  const [size, setSize] = useState<number | null>(null);
  const { width, height } = box;

  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps -- measure-then-fit: back to the text size before paint; the effect below measures it
  useLayoutEffect(() => setSize(null), [width, height, cap, ...deps]);
  useLayoutEffect(() => {
    let live = true;
    document.fonts?.ready.then(() => live && setSize(null)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  useLayoutEffect(() => {
    const el = target.current;
    if (!el || cap === null || size !== null || width <= 0 || height <= 0) return;
    const measure = () => {
      // The layout size, not getBoundingClientRect: the designer's canvas is scaled down with a transform.
      const style = getComputedStyle(el);
      const w = parseFloat(style.width) || el.offsetWidth;
      const h = parseFloat(style.height) || el.offsetHeight;
      // A pixel over still fits: a box is drawn at whole pixels and may come up a pixel short of its need (stepsFor).
      if (w <= width + 1 && h <= height + 1) return;
      setSize(Math.max(1, Math.floor(cap * Math.min(width / w, height / h))));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, size, cap, width, height, ...deps]);

  return size;
}
