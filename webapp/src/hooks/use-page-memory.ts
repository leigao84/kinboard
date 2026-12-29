"use client";

import { createContext, useContext, useEffect, useState, type Dispatch, type MouseEvent, type SetStateAction } from "react";
import { useRouter } from "next/navigation";
import { isOneStepBack, type PageVisit } from "@/lib/page-memory";

/** The visit a page belongs to; RouteTransition provides it. */
export const PageVisitContext = createContext<PageVisit | null>(null);

/**
 * useState for what a page is showing: a search, a filter, a week. Back from
 * another page, by the arrow or the browser's Back, it is as it was; opened
 * through the navigation bar the page starts with `initial`
 * (lib/page-memory.ts). The third value says whether it was brought back.
 */
export function useKept<T>(key: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>, boolean] {
  const visit = useContext(PageVisitContext);
  const [restored] = useState(() => visit?.kept.has(key) ?? false);
  const [value, setValue] = useState<T>(() =>
    visit?.kept.has(key) ? (visit.kept.get(key) as T) : typeof initial === "function" ? (initial as () => T)() : initial,
  );
  useEffect(() => {
    visit?.kept.set(key, value);
  }, [visit, key, value]);
  return [value, setValue, restored];
}

/**
 * The way back from this page: to the page one came from, or to `fallback`
 * when it was opened through the bar or by its address. Put `href` and
 * `onClick` on the link, and `data-way-back`, by which the page memory knows
 * it for one (as on any other link that leads back). `from` is the page's path, to name it.
 */
export function usePageBack(fallback: string | undefined) {
  const visit = useContext(PageVisitContext);
  const router = useRouter();
  const from = fallback === undefined ? null : visit?.from ?? null;
  return {
    href: from?.href ?? fallback,
    from: from?.path ?? null,
    onClick: (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!visit || !from || !isOneStepBack(visit)) return;
      // The same step as the browser's Back, so that the next one leads further back.
      event.preventDefault();
      router.back();
    },
  };
}
