/**
 * The pages in this device's navigation bar, beside Home and "All pages".
 * Per device, like the order (nav-order.ts): the kitchen wall and a child's
 * phone want different ones. Stored is what somebody chose; until then the
 * bar fills itself (favouriteItems).
 */
const KEY = "tiedenwerk.nav-favourites";
export const NAV_FAVOURITES_EVENT = "tiedenwerk:nav-favourites-change";

/** The bar of a device that chose nothing and arranged nothing: what a family opens most. */
const FIRST = ["/calendar", "/todos", "/shopping", "/meals", "/home-automation", "/energy"];

/** The stored choice as text, so it can be compared as a snapshot; null when nothing was chosen. */
export function readNavFavourites(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function parseNavFavourites(raw: string | null): readonly string[] | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : null;
  } catch {
    return null;
  }
}

/** `null` forgets the choice: the bar fills itself again. */
export function setNavFavourites(hrefs: readonly string[] | null) {
  try {
    if (hrefs) window.localStorage.setItem(KEY, JSON.stringify(hrefs));
    else window.localStorage.removeItem(KEY);
  } catch {
    /* a full or blocked storage: the bar stays as it is */
  }
  window.dispatchEvent(new Event(NAV_FAVOURITES_EVENT));
}

/** How many favourites a bar of this width holds with their names; the bar itself drops one more if long names need it. */
export function navFavouriteLimit(width: number): number {
  if (width < 768) return 3;
  if (width < 1280) return 4;
  return width < 1536 ? 5 : 6;
}

/** What can be a favourite: every page but Home, which is always there, and Settings, which has its button in the overview. */
export function canBeFavourite(href: string): boolean {
  return href !== "/" && href !== "/settings";
}

/**
 * The favourites among `items` (in the device's order), at most `limit`. Chosen
 * ones if somebody chose. Otherwise the first of the device's own order if it
 * has one, so a bar somebody arranged keeps its beginning, or else FIRST.
 */
export function favouriteItems<T extends { href: string }>(
  items: readonly T[],
  chosen: readonly string[] | null,
  arranged: boolean,
  limit: number,
): T[] {
  const pages = items.filter((item) => canBeFavourite(item.href));
  if (chosen) return pages.filter((item) => chosen.includes(item.href)).slice(0, limit);
  if (arranged) return pages.slice(0, limit);
  const first = pages.filter((item) => FIRST.includes(item.href));
  const picked = new Set([...first, ...pages.filter((item) => !FIRST.includes(item.href))].slice(0, limit).map((item) => item.href));
  return pages.filter((item) => picked.has(item.href));
}
