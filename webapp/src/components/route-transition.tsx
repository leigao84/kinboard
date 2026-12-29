"use client";

import { useEffect, useLayoutEffect, useMemo, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { PageVisitContext } from "@/hooks/use-page-memory";
import { arriveAt, resolveVisit, watchPage } from "@/lib/page-memory";

// The server draws the page too, where a layout effect only warns.
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * One fade for every page: it comes once, as a whole, in 0.2 s (.page-enter
 * in globals.css, which follows the Animations setting; nothing on a page
 * comes in on its own after it). And one memory: a page one comes back to is
 * where it was left (lib/page-memory.ts).
 *
 * The page before it is not faded out. By the time the path changes the
 * router has already put the new page where the old one was, so a wrapper
 * that fades out takes the *new* page with it: it flashed up, faded, left
 * the screen empty, and was mounted a second time to fade in.
 */
export function RouteTransition({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // Next replaces the step inside the shared wizard layout. A new key here as
  // well would mount the incoming step twice (including its completion POST)
  // and make the language and exit controls blink.
  const page = pathname.startsWith("/setup/") ? "/setup" : pathname;
  const arrival = useMemo(() => resolveVisit(pathname), [pathname]);

  useEffect(watchPage, []);
  // After the router's own scroll to the top, which is an effect further down, and before the page is painted.
  useBrowserLayoutEffect(() => arriveAt(arrival), [arrival]);

  return (
    <PageVisitContext.Provider value={arrival.visit}>
      <div key={page} className="page-enter">
        {children}
      </div>
    </PageVisitContext.Provider>
  );
}
