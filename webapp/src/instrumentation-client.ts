/**
 * Runs before the app starts, so this listener is called ahead of the
 * router's. That order is the point: Chromium calls the listeners for a step
 * back in the order they were added, so one added later by a page never gets
 * to hold the step back. use-leave-guard.ts sets the function while a page
 * has something to lose.
 */
declare global {
  interface Window {
    __holdBack?: (e: PopStateEvent) => void;
    /** The page memory's note that this is a step back or forward (lib/page-memory.ts). */
    __steppedBack?: () => void;
    /** Leave without the browser asking "Leave site?" (hooks/use-return-to-dashboard.ts). */
    __leaveUnasked?: boolean;
  }
}

window.addEventListener("popstate", (e) => window.__holdBack?.(e));
// Not for a step that was held back. Ahead of the router's as well: it can
// draw the page before a listener added after its own has been called.
window.addEventListener("popstate", () => window.__steppedBack?.());

// Ahead of a page's own listener for the same reason: a capturing listener
// added later does not come first on the window.
window.addEventListener("beforeunload", (e) => {
  if (window.__leaveUnasked) e.stopImmediatePropagation();
});

export {};
