"use client";

import { useEffect, type RefObject } from "react";

/** The banners' height on the root, for a page that is exactly one screen tall (globals.css, designed-home.tsx). */
const HEIGHT_VAR = "--safety-banner-h";
/**
 * Where the banners' bottom edge is, from the top of the screen: their height
 * plus the notch (they sit below `--safe-top`). What a top-pinned sheet or a
 * dialog's height budget must clear; unset with no banner.
 */
const OFFSET_VAR = "--safety-banner-offset";

const banners = new Set<HTMLElement>();

function publish() {
  const root = document.documentElement;
  let height = 0;
  for (const el of banners) height += el.getBoundingClientRect().height;
  if (banners.size === 0) {
    root.style.removeProperty(HEIGHT_VAR);
    root.style.removeProperty(OFFSET_VAR);
    return;
  }
  root.style.setProperty(HEIGHT_VAR, `${height}px`);
  root.style.setProperty(OFFSET_VAR, `calc(${height}px + var(--safe-top, 0px))`);
}

/**
 * Tells the page how much room the banners above it take: the smoke and leak
 * banner and the finished timer's, one under the other when both are up.
 * `shown` changes when the element does (null: no banner).
 */
export function useBannerSpace(ref: RefObject<HTMLElement | null>, shown: string | null) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    banners.add(el);
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => {
      ro.disconnect();
      banners.delete(el);
      publish();
    };
  }, [ref, shown]);
}
