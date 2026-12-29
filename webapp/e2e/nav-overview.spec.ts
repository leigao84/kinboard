import { expect, test } from "@playwright/test";
import { NAV_ITEMS } from "../src/lib/constants";
import { canBeFavourite, favouriteItems, navFavouriteLimit, parseNavFavourites } from "../src/lib/nav-favourites";
import { groupNavItems, NAV_GROUPS, navGroupOf } from "../src/lib/nav-groups";

/** What the bar holds and how "All pages" sorts, without a browser. The bar on screen: nav-overview-ui.spec.ts. */
const items = NAV_ITEMS.map(({ href }) => ({ href }));
const hrefs = (list: { href: string }[]) => list.map((item) => item.href);

test("every page has a group of its own, and Home and Settings are in none", () => {
  const grouped = NAV_GROUPS.flatMap((g) => [...g.hrefs]) as string[];
  expect(grouped.toSorted()).toEqual(hrefs(items).filter(canBeFavourite).toSorted());
  expect(navGroupOf("/ha/living-room")).toBe("house");
  const shown = groupNavItems([...items, { href: "/ha/living-room" }], false).flatMap((g) => hrefs(g.items));
  expect(shown).toHaveLength(items.length - 2 + 1);
  expect(groupNavItems([{ href: "/" }, { href: "/shopping" }], false).map((g) => g.key)).toEqual(["kitchen"]);
});

test("a group follows the order the device arranged", () => {
  const arranged = [{ href: "/recipes" }, { href: "/shopping" }];
  expect(hrefs(groupNavItems(arranged, true)[0].items)).toEqual(["/recipes", "/shopping"]);
  expect(hrefs(groupNavItems(arranged, false)[0].items)).toEqual(["/shopping", "/recipes"]);
});

test("a device that chose nothing gets what families open most, filled up when pages are missing", () => {
  expect(hrefs(favouriteItems(items, null, false, 4))).toEqual(["/calendar", "/todos", "/shopping", "/meals"]);
  expect(hrefs(favouriteItems(items, null, false, 3))).toEqual(["/calendar", "/todos", "/shopping"]);
  const without = items.filter((item) => item.href !== "/todos" && item.href !== "/home-automation" && item.href !== "/energy");
  const filled = hrefs(favouriteItems(without, null, false, 6));
  expect(filled).toHaveLength(6);
  expect(filled).toEqual(expect.arrayContaining(["/calendar", "/shopping", "/meals"]));
  // "Icons only": every page.
  expect(favouriteItems(items, null, false, Infinity)).toHaveLength(items.length - 2);
});

test("a device that arranged its bar before keeps the beginning of it", () => {
  const order = [{ href: "/" }, { href: "/news" }, { href: "/cameras" }, { href: "/calendar" }, { href: "/todos" }];
  expect(hrefs(favouriteItems(order, null, true, 3))).toEqual(["/news", "/cameras", "/calendar"]);
});

test("chosen favourites come in the device's order, none is a choice too, and a broken store is no choice", () => {
  expect(hrefs(favouriteItems(items, ["/energy", "/calendar", "/gone"], false, 4))).toEqual(["/calendar", "/energy"]);
  expect(favouriteItems(items, [], false, 4)).toEqual([]);
  expect(parseNavFavourites("{oops")).toBeNull();
  expect(parseNavFavourites('["/news",7]')).toEqual(["/news"]);
});

test("the bar holds three on a phone, four on a portrait wall, six on a wide one", () => {
  expect([390, 1080, 1366, 1920].map(navFavouriteLimit)).toEqual([3, 4, 5, 6]);
});
