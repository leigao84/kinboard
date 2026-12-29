"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  effectiveHiddenNavItems,
  getHiddenNavItems,
  getNavIconsOnly,
  getNotificationBellHidden,
  NAV_VISIBILITY_EVENT,
} from "@/lib/nav-visibility";
import { useFamilyStore } from "@/stores/family-store";

/**
 * The nav items hidden on this device. Both bottom bars and Settings →
 * Navigation read it here, so all three agree on what a non-kiosk device may
 * hide -- see effectiveHiddenNavItems.
 */
export function useHiddenNavItems(): readonly string[] {
  const [hidden, setHidden] = useState<readonly string[]>([]);
  const { device } = useFamilyStore();
  const isKiosk = device?.is_kiosk ?? false;
  useEffect(() => {
    const update = () => setHidden(getHiddenNavItems());
    update();
    window.addEventListener(NAV_VISIBILITY_EVENT, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(NAV_VISIBILITY_EVENT, update);
      window.removeEventListener("storage", update);
    };
  }, []);
  return useMemo(() => effectiveHiddenNavItems(hidden, isKiosk), [hidden, isKiosk]);
}

/** A per-device nav flag from local storage, following changes from any tab. */
function useNavFlag(read: () => boolean): boolean {
  const [value, setValue] = useState(false);
  useEffect(() => {
    const update = () => setValue(read());
    update();
    window.addEventListener(NAV_VISIBILITY_EVENT, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(NAV_VISIBILITY_EVENT, update);
      window.removeEventListener("storage", update);
    };
  }, [read]);
  return value;
}

export function useNavIconsOnly(): boolean {
  return useNavFlag(getNavIconsOnly);
}

function subscribeNavFlags(onChange: () => void): () => void {
  window.addEventListener(NAV_VISIBILITY_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(NAV_VISIBILITY_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * Read during render rather than after paint (useNavFlag's effect): the bell
 * and its unread count are exactly what this switch exists to keep off the
 * screen, so they must not be drawn for a frame on every page load first.
 * The server snapshot is "shown"; the browser's own answer replaces it while
 * hydrating.
 */
export function useNotificationBellHidden(): boolean {
  return useSyncExternalStore(subscribeNavFlags, getNotificationBellHidden, () => false);
}
