"use client";

import { useMemo, useSyncExternalStore } from "react";
import type { NavEntry } from "@/lib/constants";
import {
  NAV_FAVOURITES_EVENT,
  canBeFavourite,
  favouriteItems,
  navFavouriteLimit,
  parseNavFavourites,
  readNavFavourites,
  setNavFavourites,
} from "@/lib/nav-favourites";
import { useNavIconsOnly } from "./use-hidden-nav-items";
import { useNavOrder } from "./use-nav-order";

function subscribe(onChange: () => void) {
  window.addEventListener(NAV_FAVOURITES_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(NAV_FAVOURITES_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function subscribeWidth(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

/**
 * This device's favourites among the pages it shows, and how to change them.
 * With "Icons only" on (a wide bar only) there is no limit: the bar shows
 * every page it has room for, or exactly the chosen ones.
 */
export function useNavFavourites(items: readonly NavEntry[]) {
  const raw = useSyncExternalStore(subscribe, readNavFavourites, () => null);
  const widthLimit = useSyncExternalStore(subscribeWidth, () => navFavouriteLimit(window.innerWidth), () => 4);
  const iconsOnly = useNavIconsOnly();
  const arranged = (useNavOrder()?.length ?? 0) > 0;
  const limit = iconsOnly && widthLimit > 3 ? Infinity : widthLimit;

  return useMemo(() => {
    const chosen = parseNavFavourites(raw);
    const inBar = favouriteItems(items, chosen, arranged, limit);
    const starred = chosen
      ? items.filter((item) => canBeFavourite(item.href) && chosen.includes(item.href)).map((item) => item.href)
      : inBar.map((item) => item.href);
    return {
      /** What the bar shows, in the device's order. */
      inBar,
      /** Every page with a star; more than the bar holds after a turn from landscape to portrait. */
      starred,
      limit,
      full: starred.length >= limit,
      arranged,
      toggle: (href: string) => {
        // The first change starts from what the bar shows; pages chosen but not visible right now stay chosen.
        const from = chosen ?? starred;
        setNavFavourites(from.includes(href) ? from.filter((h) => h !== href) : [...from, href]);
      },
    };
  }, [raw, items, arranged, limit]);
}

export type NavFavourites = ReturnType<typeof useNavFavourites>;
