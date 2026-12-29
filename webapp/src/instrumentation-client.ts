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
  }
}

window.addEventListener("popstate", (e) => window.__holdBack?.(e));

export {};
