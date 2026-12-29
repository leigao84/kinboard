"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";

/** Nothing being read and nothing changing size for this long: Home stands still. */
const QUIET_MS = 150;
/** Shown after this long whatever is still missing: a slow source must not keep the clock off the wall. */
const MAX_WAIT_MS = 4_000;

/** Home has waited for a slow server already (designed-home.tsx): not a second time here. */
export const HomeIsLate = createContext(false);

/**
 * The built-in Home's column, kept out of sight until its cards have their
 * first answers. The cards stand at the bottom of the screen and the clock in
 * the space above them, so each card that filled in on its own moved all the
 * others, while somebody was already reaching for one.
 *
 * Only a first answer counts, a first failure included. Coming back to Home finds
 * everything in the cache, and nothing is held back. A card whose source is
 * slower than MAX_WAIT_MS still moves its neighbours when it arrives.
 */
export function HomeColumn({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const ref = useRef<HTMLDivElement>(null);
  const [settled, setSettled] = useState(useContext(HomeIsLate));
  // Fades in on its own only after a wait; otherwise the page's fade is enough.
  const [waited, setWaited] = useState(false);

  useEffect(() => {
    // The cards' own effects have run by now, so what they ask for is under way.
    const reading = () => client.isFetching({ predicate: ({ state }) => state.status === "pending" && state.fetchFailureCount === 0 }) > 0;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      stop();
      setSettled(true);
    };
    const look = () => {
      clearTimeout(quiet);
      quiet = reading() ? undefined : setTimeout(show, QUIET_MS);
    };
    const limit = setTimeout(show, MAX_WAIT_MS);
    const unsubscribe = client.getQueryCache().subscribe(look);
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(look);
    const stop = () => {
      clearTimeout(quiet);
      clearTimeout(limit);
      unsubscribe();
      resize?.disconnect();
    };
    if (reading()) {
      queueMicrotask(() => setWaited(true));
      for (const part of ref.current?.children ?? []) resize?.observe(part);
      look();
    } else {
      // Not on a timer: that came a quarter of a second into the page's fade.
      queueMicrotask(show);
    }
    return stop;
  }, [client]);

  return (
    <div
      ref={ref}
      // `has-fab` reserves a corner's worth of space at the end of the column
      // so the floating lights button stops sitting on top of the last
      // widget's content.
      className={`has-fab home-column relative z-10 flex flex-col p-4 md:p-6 lg:p-8 safe-area-inset ${settled ? (waited ? "page-enter" : "") : "invisible opacity-0"}`}
      style={{ minHeight: "calc(100vh - var(--nav-spacing) - var(--safe-top))" }}
      aria-busy={!settled}
    >
      {children}
    </div>
  );
}
