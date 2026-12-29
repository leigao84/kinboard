/**
 * Remembers from which page /einkaufen was entered, so that "Fertig" leads
 * back there.
 *
 * /einkaufen has no navigation of its own, and `display-mode` cannot tell
 * whether it runs as the installed shopping app or inside the main app's
 * window or a fullscreen kiosk browser, where a page without a way out left
 * only killing the browser (discussion #289).
 *
 * sessionStorage is per tab and survives a full document load within that
 * tab, so the buttons that link here (plain <a> tags, deliberately) can leave
 * a note that the page reads on arrival. A launch of the installed shopping
 * app is a fresh browsing context with nothing in it: it goes to /shopping,
 * which has the way back.
 */

const KEY = "tiedenwerk-einkaufen-entered-from";

/** Call from the click handler of any in-app link to /einkaufen. */
export function markEinkaufenEntry(): void {
  try {
    sessionStorage.setItem(KEY, window.location.pathname);
  } catch {
    // Storage blocked: the link still works, "Fertig" then goes
    // to /shopping.
  }
}

/**
 * The same-origin path /einkaufen was entered from, or null when it was
 * launched directly (installed shopping app, push notification, typed URL).
 */
export function readEinkaufenEntry(): string | null {
  try {
    const from = sessionStorage.getItem(KEY);
    // Only ever a path we wrote ourselves, but it becomes an href: refuse
    // anything that isn't plainly same-origin, and a loop back to itself.
    if (!from || !from.startsWith("/") || from.startsWith("//")) return null;
    if (from.startsWith("/einkaufen")) return null;
    return from;
  } catch {
    return null;
  }
}
