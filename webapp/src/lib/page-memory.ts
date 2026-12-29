import { markEntry } from "@/components/entry-mark";

/*
  Where one was: which page led to this one, how far it was scrolled, what was
  searched and filtered there, and which entry was opened.

  Only the ways back lead there: the arrow in the app, the browser's Back and
  Forward, and a page that sends one back when it is done (`goBackTo`). Any
  other link opens its page anew, also one that was open before: what the link
  asks for counts then (/calendar?date=…), not what was left there. A page
  opened through the navigation bar or a notification leads Home as well, and a
  wall screen that goes Home by itself forgets everything
  (use-return-to-dashboard.ts).

  Kept in memory only: a reload starts afresh. RouteTransition asks `resolve`
  while it draws a new page and calls `arrive` once that page is on screen;
  pages read their entry through hooks/use-page-memory.ts.
*/
export interface PageVisit {
  path: string;
  /** The page's address as it was last seen, with its query and hash. */
  href: string;
  y: number;
  /** The row, card or link that was opened last. */
  opened: { id?: string; path?: string } | null;
  /** What useKept holds: search, filters, the week or day on screen. */
  kept: Map<string, unknown>;
  /** The page one came from, or null: opened through the bar or a notification, or first of all. */
  from: PageVisit | null;
  /** history.length on arrival, when `from` is exactly one step back in it. */
  depth: number | null;
}

export interface Arrival {
  visit: PageVisit;
  /** Back at a page that was open before, rather than on a new one. */
  returning: boolean;
}

/** More pages than anybody goes back through. */
const MOST_VISITS = 30;
/** Browsers keep 50 steps; from there on history.length says nothing. */
const HISTORY_LIMIT = 50;

let current: PageVisit | null = null;
/** Latest last, for the browser's own Back and Forward. */
let seen: PageVisit[] = [];
/** How the next page is opened, when it is not by a plain link from this one. */
let next: { path: string; how: "afresh" | "back" } | null = null;
let steppedBack = false;
let restoring = false;

/** A form that has been sent is not a place to come back to. */
const isForm = (path: string) => /\/(new|edit)$/.test(path);
/** Joining, setup and the shopping app have their own ways out. */
const hasOwnWayOut = (path: string) => /^\/(join|setup|einkaufen)(\/|$)/.test(path);

const visitOf = (path: string, from: PageVisit | null): PageVisit => ({ path, href: path, y: 0, opened: null, kept: new Map(), from, depth: null });

const address = () => window.location.pathname + window.location.search + window.location.hash;

/** Which visit a page being drawn is. Changes nothing: React may draw it twice, or not show it. */
export function resolveVisit(path: string): Arrival {
  if (!current) return { visit: visitOf(path, null), returning: false };
  if (current.path === path) return { visit: current, returning: false };
  if (steppedBack) {
    // The same page may have been opened more than once: its address tells which.
    const visits = [...seen, ...(current.from ? [current.from] : [])].filter((v) => v !== current && v.path === path);
    const visit = visits.findLast((v) => v.href === address()) ?? visits.at(-1);
    return visit ? { visit, returning: true } : { visit: visitOf(path, null), returning: false };
  }
  if (next?.path === path) {
    if (next.how === "back") for (let v = current.from; v; v = v.from) if (v.path === path) return { visit: v, returning: true };
    return { visit: visitOf(path, null), returning: false };
  }
  const from = isForm(current.path) ? current.from : current;
  return { visit: visitOf(path, from && !hasOwnWayOut(from.path) ? from : null), returning: false };
}

/** The page is on screen. Returns what stops putting it back in its place. */
export function arriveAt({ visit, returning }: Arrival): (() => void) | undefined {
  if (visit === current) return;
  const before = current;
  visit.depth = !returning && !steppedBack && before !== null && visit.from === before ? window.history.length : steppedBack ? visit.depth : null;
  current = visit;
  visit.href = address();
  let oldest: PageVisit | null = visit;
  for (let i = 1; i < MOST_VISITS && oldest; i++) oldest = oldest.from;
  if (oldest) oldest.from = null;
  seen = [...seen.filter((v) => v !== visit), visit].slice(-MOST_VISITS);
  next = null;
  steppedBack = false;
  return returning ? putBack(visit) : undefined;
}

/** The next page is opened from the bar, a shortcut or a notification, not from this one. */
export function openAfresh(path: string): void {
  next = { path, how: "afresh" };
}

/** The next page is one to go back to: after saving, deleting or cancelling. Call it right before the router. */
export function goBackTo(path: string): void {
  next = { path: path.split(/[?#]/)[0], how: "back" };
}

/** How the page just asked for would be opened, to be said again once somebody has agreed to leave (use-leave-guard.ts). */
export function rememberNext(): () => void {
  const asked = next;
  return () => {
    next = asked;
  };
}

/** Nobody is coming back: the wall screen went Home by itself. */
export function forgetPages(): void {
  current = current && visitOf(current.path, null);
  seen = [];
  next = { path: "/", how: "afresh" };
}

/** The page one came from is one step back in the browser's history too. */
export function isOneStepBack(visit: PageVisit): boolean {
  return visit === current && visit.depth !== null && visit.depth < HISTORY_LIMIT && visit.depth === window.history.length;
}

/** True while a page opened earlier is being put back in its place. */
export function isPuttingBack(): boolean {
  return restoring;
}

/** Scrolls to where the page was, waiting for its content to be there, and marks what had been opened. */
function putBack(visit: PageVisit): () => void {
  const { y } = visit;
  const opened = visit.opened;
  restoring = true;
  let frame = 0;
  let there = false;
  let marked = false;
  const started = performance.now();
  const step = () => {
    // A few frames more even when it is there: the router scrolls to the top as
    // well. Asked before scrolling: on a busy screen the next frame can be a
    // second away, and whoever has moved on by then is not pulled back.
    if (performance.now() - started >= (there && marked ? 120 : 3_000)) return arrived();
    if (Math.abs(window.scrollY - y) > 1) window.scrollTo({ top: y, behavior: "instant" });
    there = Math.abs(window.scrollY - y) <= 1;
    if (!marked && there) marked = !opened || markEntry(opened, "back");
    frame = requestAnimationFrame(step);
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const event of ["wheel", "touchstart", "pointerdown", "keydown"]) window.removeEventListener(event, arrived);
    restoring = false;
  };
  // Not when the page is left, which only stops it: the next page is in the
  // document by then, and its height would be noted as this one's place.
  const arrived = () => {
    stop();
    if (current === visit) visit.y = window.scrollY;
  };
  // Somebody who scrolls or taps already knows where they want to be.
  for (const event of ["wheel", "touchstart", "pointerdown", "keydown"]) window.addEventListener(event, arrived, { passive: true });
  step();
  return stop;
}

/** Follows the page on screen; mounted once, by RouteTransition. */
export function watchPage(): () => void {
  const onScroll = () => {
    if (current && !restoring && !steppedBack && window.location.pathname === current.path) current.y = window.scrollY;
  };
  const noteAddress = () => {
    if (current && window.location.pathname === current.path) current.href = address();
  };
  const onClick = (event: MouseEvent) => {
    noteAddress();
    steppedBack = false;
    next = null;
    if (!(event.target instanceof Element) || !current) return;
    const link = event.target.closest<HTMLAnchorElement>("a[href]");
    const path = link ? new URL(link.href, window.location.href).pathname : undefined;
    if (link?.closest("[data-nav-bar], [data-testid=page-overview]")) {
      if (path) openAfresh(path);
      return;
    }
    if (path && link?.hasAttribute("data-way-back")) {
      goBackTo(path);
      return;
    }
    // A tap in a dialog keeps the entry that opened it.
    const id = event.target.closest<HTMLElement>("[data-entry]")?.dataset.entry;
    if (id) current.opened = { id, path };
    else if (path && link?.closest("main")) current.opened = { path };
  };
  const onPopState = () => {
    // A step within one page (a sheet closed) changes no page.
    steppedBack = !!current && window.location.pathname !== current.path;
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("keydown", noteAddress, true);
  document.addEventListener("click", onClick, true);
  window.__steppedBack = onPopState;
  return () => {
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("keydown", noteAddress, true);
    document.removeEventListener("click", onClick, true);
    window.__steppedBack = undefined;
  };
}

/** For tests. */
export function resetPageMemory(): void {
  current = null;
  seen = [];
  next = null;
  steppedBack = false;
  restoring = false;
}
