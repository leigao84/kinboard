"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { OfflineShoppingItem } from "@/hooks/use-offline-shopping";
import { motionLevel } from "@/lib/motion";

/** How long the list stands still after the last tick, touch or scroll. */
export const SETTLE_MS = 2_500;

export interface SettledRow {
  item: OfflineShoppingItem;
  /** The item as the list was held with it: this, not `item`, says where the row stands. */
  place: OfflineShoppingItem;
  /** Ticked, or no longer on the list. */
  done: boolean;
  /** Deleted, here or by somebody else: it only keeps its place. */
  gone: boolean;
}

/** The rows to draw: the ones the list was held with, as they are now. */
export function settledRows(
  held: readonly OfflineShoppingItem[] | null,
  items: readonly OfflineShoppingItem[],
): SettledRow[] {
  if (!held) return items.filter((item) => !item.checked).map((item) => ({ item, place: item, done: false, gone: false }));
  const now = new Map(items.map((item) => [item.id, item]));
  return held.map((was) => {
    const item = now.get(was.id);
    return { item: item ?? was, place: was, done: !item || !!item.checked, gone: !item };
  });
}

interface Before {
  tops: Map<HTMLElement, number>;
  /** The rows' controls in order, and which of them had the focus. */
  controls: HTMLElement[];
  focused: number;
}

/**
 * The open items, standing still while somebody ticks: a ticked row stays
 * where it is, struck through, and what the others change meanwhile waits
 * too, so that the next tap always lands on what the eye has picked. Only once
 * nobody has ticked, touched or scrolled for a moment do the rows close up,
 * around the first one in view.
 */
export function useSettledList(items: readonly OfflineShoppingItem[], list: RefObject<HTMLElement | null>) {
  const [held, setHeld] = useState<readonly OfflineShoppingItem[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const before = useRef<Before | null>(null);
  const holding = held !== null;

  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const settle = useCallback(() => {
    stop();
    const root = list.current;
    if (root) {
      const controls = [...root.querySelectorAll<HTMLElement>("[data-row-control]")];
      before.current = {
        tops: new Map([...root.querySelectorAll<HTMLElement>("[data-settles]")].map((el) => [el, el.getBoundingClientRect().top])),
        controls,
        focused: controls.indexOf(document.activeElement as HTMLElement),
      };
    }
    setHeld(null);
  }, [list, stop]);

  const wait = useCallback(() => {
    stop();
    timer.current = setTimeout(settle, SETTLE_MS);
  }, [settle, stop]);

  /** Call before a change made by tapping a row. */
  const hold = () => {
    setHeld((current) => current ?? items.filter((item) => !item.checked));
    wait();
  };

  useEffect(() => stop, [stop]);

  // Not under a finger, and not while the list is still running on after a swipe.
  useEffect(() => {
    if (!holding) return;
    let down = false;
    const onDown = () => {
      down = true;
      stop();
    };
    const onUp = () => {
      down = false;
      wait();
    };
    const onMove = () => {
      if (!down) wait();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    window.addEventListener("scroll", onMove, { passive: true });
    window.addEventListener("keydown", onMove, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      window.removeEventListener("scroll", onMove);
      window.removeEventListener("keydown", onMove, true);
    };
  }, [holding, stop, wait]);

  useLayoutEffect(() => {
    const was = before.current;
    before.current = null;
    if (holding || !was) return;
    closeUp(was);
  }, [holding]);

  return { rows: settledRows(held, items), hold, settle };
}

function closeUp({ tops, controls, focused }: Before): void {
  const left = [...tops].filter(([el]) => el.isConnected);
  // The first row in view keeps its place on the screen, whatever went above it.
  const anchor = left.find(([, top]) => top >= 0);
  const moved = anchor ? anchor[0].getBoundingClientRect().top - anchor[1] : 0;
  if (moved) window.scrollBy({ top: moved, behavior: "instant" });

  if (motionLevel() === "full") {
    const shift = new Map(left.map(([el, top]) => [el, top - el.getBoundingClientRect().top]));
    for (const [el, dy] of shift) {
      const section = el.parentElement?.closest<HTMLElement>("[data-settles]");
      const own = dy - ((section && shift.get(section)) ?? 0);
      if (Math.abs(own) > 1) el.animate?.([{ transform: `translateY(${own}px)` }, { transform: "none" }], { duration: 180, easing: "ease-out" });
    }
  }

  // The keyboard goes on from the row that went, not from the top of the page.
  if (focused < 0 || controls[focused].isConnected) return;
  const next = controls.slice(focused).find((el) => el.isConnected) ?? controls.slice(0, focused).reverse().find((el) => el.isConnected);
  (next ?? document.getElementById("main-content"))?.focus({ preventScroll: true });
}
