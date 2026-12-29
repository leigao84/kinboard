import { scrollBehavior } from "@/lib/motion";

/** How long a saved entry stays lit, and the one somebody comes back to stays outlined. */
export const MARK_MS = 2_000;

export interface EntryRef {
  /** The row's or card's `data-entry`. */
  id?: string;
  /** Or the address the entry links to. */
  path?: string;
}

/**
 * The entry on the page, every place it is drawn (an event is in the month
 * and in the day's list). Empty: filtered out, on another day, not drawn yet.
 */
export function findEntry({ id, path }: EntryRef): HTMLElement[] {
  const shown = (selector: string, matches: (el: HTMLElement) => boolean) =>
    [...document.querySelectorAll<HTMLElement>(selector)].filter((el) => matches(el) && el.getClientRects().length > 0);
  if (id) {
    const all = shown("[data-entry]", (el) => el.dataset.entry === id);
    // In an open sheet (a day's events on a phone) it is the one that can be seen.
    const inSheet = all.filter((el) => el.closest("[role=dialog][data-state=open]"));
    const places = inSheet.length > 0 ? inSheet : all.filter((el) => !el.closest("[role=dialog]"));
    if (places.length > 0) return places;
  }
  return path ? shown("main a[href]", (el) => el.getAttribute("href") === path) : [];
}

function coversText(entry: HTMLElement, badge: HTMLElement): boolean {
  const box = badge.getBoundingClientRect();
  const texts = document.createTreeWalker(entry, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (texts.nextNode()) {
    if (badge.contains(texts.currentNode)) continue;
    range.selectNodeContents(texts.currentNode);
    for (const r of range.getClientRects()) {
      if (r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom) return true;
    }
  }
  return false;
}

let unmark: (() => void) | null = null;

/**
 * Marks an entry in its place for two seconds: outlined when somebody comes
 * back to it, tinted with `label` on it after a save (`data-mark` in
 * globals.css). One entry at a time. False when it is not on the page;
 * `onGone` when it leaves meanwhile, because the filter no longer lets it through.
 */
export function markEntry(ref: EntryRef, as: "back" | "saved", { label, onGone }: { label?: string; onGone?: () => void } = {}): boolean {
  if (findEntry(ref).length === 0) return false;
  unmark?.();
  let marked: HTMLElement[] = [];
  let badge: HTMLElement | null = null;
  let missing: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    for (const el of marked) el.removeAttribute("data-mark");
    badge?.remove();
    badge = null;
  };
  // The list may draw the row anew while it is lit (a reload after the save,
  // a move to another group): the mark goes with the entry, not the element.
  const apply = () => {
    const now = findEntry(ref);
    const same = now.length === marked.length && now.every((el, i) => el === marked[i] && el.dataset.mark === as);
    if (now.length === 0) {
      // Not at once: a list that is drawn anew is empty for a moment.
      missing ??= setTimeout(() => {
        unmark?.();
        onGone?.();
      }, 300);
      return;
    }
    clearTimeout(missing);
    missing = undefined;
    if (same && (!badge || badge.isConnected)) return;
    clear();
    marked = now;
    // A save can move the entry to another group further down.
    if (as === "saved") showEntry(ref);
    for (const el of marked) el.dataset.mark = as;
    // An event in the month grid is lit too, but has no room for a word.
    const roomy = marked.find((el) => el.offsetWidth >= 180 && el.offsetHeight >= 44);
    if (!label || !roomy) return;
    badge = document.createElement("span");
    badge.className = "entry-mark-label";
    badge.setAttribute("aria-hidden", "true");
    badge.textContent = label;
    roomy.append(badge);
    // Beside the entry's own words where there is room: a long second line leaves none at the bottom.
    if (coversText(roomy, badge)) {
      badge.dataset.at = "top";
      if (coversText(roomy, badge)) delete badge.dataset.at;
    }
  };
  apply();
  const watch = new MutationObserver(apply);
  watch.observe(document.body, { childList: true, subtree: true });
  const timer = setTimeout(() => unmark?.(), MARK_MS);
  unmark = () => {
    clearTimeout(timer);
    clearTimeout(missing);
    watch.disconnect();
    clear();
    unmark = null;
  };
  return true;
}

/** Says something to a screen reader only: the mark itself is a picture. */
export function announce(text: string): void {
  let region = document.getElementById("announcer");
  if (!region) {
    region = document.createElement("div");
    region.id = "announcer";
    region.className = "sr-only";
    region.setAttribute("role", "status");
    document.body.append(region);
  }
  region.textContent = "";
  // Emptied first, in a task of its own: the same words twice are read twice.
  setTimeout(() => (region.textContent = text), 50);
}

/** Brings an entry into view when it is not, clear of the navigation bar. */
export function showEntry(ref: EntryRef): void {
  const places = findEntry(ref);
  if (places.length === 0) return;
  const bar = [...document.querySelectorAll("[data-nav-bar]")].find((nav) => nav.getClientRects().length > 0);
  const bottom = bar ? bar.getBoundingClientRect().top : window.innerHeight;
  const seen = places.some((el) => {
    const box = el.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= bottom;
  });
  if (!seen) places[places.length - 1].scrollIntoView({ block: "center", behavior: scrollBehavior() });
}
