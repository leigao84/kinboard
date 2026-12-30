import { PLUGINS } from "@/plugins/registry";

/**
 * The page overview's groups ("All pages"): what the pages are about, in the
 * order a household looks for them. Settings is not in a group, it has its own
 * button in the overview's head. A Home Assistant dashboard the family added
 * belongs to the house; a page nobody put here goes with leisure rather than
 * missing (e2e/nav-overview.spec.ts asks for a group for every page).
 * The numbers are the order within a group, with room for plugins.
 */
const GROUPS = [
  { key: "family", pages: { "/calendar": 10, "/todos": 20, "/schedule": 30, "/birthdays": 40, "/rewards": 100 } },
  { key: "kitchen", pages: { "/shopping": 10, "/meals": 20, "/recipes": 30 } },
  { key: "house", pages: { "/home-automation": 10 } },
  { key: "leisure", pages: { "/news": 50 } },
] as const;

export type NavGroupKey = (typeof GROUPS)[number]["key"];

/** The groups with their pages in order: the ones above and each plugin's (`navItem.overview`). */
export const NAV_GROUPS: readonly { key: NavGroupKey; hrefs: readonly string[] }[] = GROUPS.map(({ key, pages }) => {
  const plugins = PLUGINS.filter((plugin) => plugin.navItem.overview.group === key);
  const placed: [string, number][] = [
    ...Object.entries(pages),
    ...plugins.map(({ navItem }): [string, number] => [navItem.href, navItem.overview.order]),
  ];
  return { key, hrefs: placed.sort((a, b) => a[1] - b[1]).map(([href]) => href) };
});

export function navGroupOf(href: string): NavGroupKey {
  if (href.startsWith("/ha/")) return "house";
  return NAV_GROUPS.find((g) => g.hrefs.includes(href))?.key ?? "leisure";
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
        const i = group.hrefs.indexOf(href);
        return i < 0 ? group.hrefs.length : i;
      };
      own.sort((a, b) => at(a.href) - at(b.href));
    }
    return { key: group.key, items: own };
  }).filter((group) => group.items.length > 0);
}
