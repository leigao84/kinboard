"use client";

import { useCallback } from "react";
import { useBrowserValue, windowEvents } from "@/hooks/use-browser-value";

export type HomeLayout = "classic" | "compact";

const KEY = "tiedenwerk.home-layout";
const EVENT = "tiedenwerk:home-layout-change";

function readLayout(): HomeLayout {
  if (typeof window === "undefined") return "classic";
  return window.localStorage.getItem(KEY) === "compact" ? "compact" : "classic";
}

// This tab's own writes announce themselves with EVENT; other tabs' with `storage`.
const subscribeLayout = windowEvents(EVENT, "storage");

export function useHomeLayout(): [HomeLayout, (value: HomeLayout) => void] {
  const layout = useBrowserValue(readLayout, "classic", subscribeLayout);

  const save = useCallback((value: HomeLayout) => {
    window.localStorage.setItem(KEY, value);
    window.dispatchEvent(new Event(EVENT));
  }, []);

  return [layout, save];
}
