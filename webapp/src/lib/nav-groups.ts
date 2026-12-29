/**
 * The page overview's groups ("All pages"): what the pages are about, in the
 * order a household looks for them. Settings is not in a group, it has its own
 * button in the overview's head. A Home Assistant dashboard the family added
 * belongs to the house; a page nobody put here goes with leisure rather than
 * missing (e2e/nav-overview.spec.ts asks for a group for every page).
 */
export const NAV_GROUPS = [
  { key: "family", hrefs: ["/calendar", "/todos", "/schedule", "/birthdays", "/notes", "/pocket-money", "/rewards"] },
  { key: "kitchen", hrefs: ["/shopping", "/meals", "/recipes"] },
  { key: "house", hrefs: ["/home-automation", "/energy", "/vehicles", "/cameras"] },
  { key: "leisure", hrefs: ["/photos", "/media", "/games", "/videos", "/news", "/stonks"] },
] as const;

export type NavGroupKey = (typeof NAV_GROUPS)[number]["key"];

export function navGroupOf(href: string): NavGroupKey {
  if (href.startsWith("/ha/")) return "house";
  return NAV_GROUPS.find((g) => (g.hrefs as readonly string[]).includes(href))?.key ?? "leisure";
}

/**
 * `items` by group, empty groups left out. Within a group the built-in order
 * above, or, on a device that arranged its navigation, that device's order.
 */
export function groupNavItems<T extends { href: string }>(items: readonly T[], arranged: boolean): { key: NavGroupKey; items: T[] }[] {
  return NAV_GROUPS.map((group) => {
    const own = items.filter((item) => item.href !== "/" && item.href !== "/settings" && navGroupOf(item.href) === group.key);
    if (!arranged) {
      const at = (href: string) => {
        const i = (group.hrefs as readonly string[]).indexOf(href);
        return i < 0 ? group.hrefs.length : i;
      };
      own.sort((a, b) => at(a.href) - at(b.href));
    }
    return { key: group.key, items: own };
  }).filter((group) => group.items.length > 0);
}
