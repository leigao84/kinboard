import { useSyncExternalStore } from "react";

function subscribe(changed: () => void) {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-screensaver"] });
  return () => observer.disconnect();
}

/**
 * Whether the screensaver covers the page (shell-extras.tsx marks <html> with
 * it). The page stays mounted underneath, so whatever only changes for
 * someone to look at (a card's rotation, a quote's poll) waits until it is gone.
 */
export function useScreensaverCovers(): boolean {
  return useSyncExternalStore(subscribe, () => document.documentElement.hasAttribute("data-screensaver"), () => false);
}
