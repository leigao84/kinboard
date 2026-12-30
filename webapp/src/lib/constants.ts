import type { ComponentType } from "react";
import type { NavLabelKey } from "@/lib/nav-labels";
import { categoryForPath } from "@/lib/settings-search/registry";
import { PLUGINS } from "@/plugins/registry";
import {
  Home,
  CalendarDays,
  GraduationCap,
  CheckSquare,
  ShoppingCart,
  ChefHat,
  UtensilsCrossed,
  Cake,
  Plug,
  Newspaper,
  Settings,
  Gift,
  type LucideIcon,
} from "lucide-react";

interface NavPage {
  href: string;
  icon: LucideIcon;
  /** Resolves to messages/{locale}.json under the `nav.*` namespace. */
  labelKey: NavLabelKey;
  /** The page's place in the navigation; the gaps are for plugins. */
  order: number;
}

/** The pages that are not a plugin's. A plugin's page is in its manifest (`navItem`). */
const CORE_PAGES: readonly NavPage[] = [
  { href: "/", icon: Home, labelKey: "home", order: 0 },
  { href: "/calendar", icon: CalendarDays, labelKey: "calendar", order: 10 },
  { href: "/schedule", icon: GraduationCap, labelKey: "schedule", order: 20 },
  { href: "/todos", icon: CheckSquare, labelKey: "todos", order: 30 },
  // Shown only once a child has a creature (RFC-017 §8.1, useVisibleNavItems).
  { href: "/rewards", icon: Gift, labelKey: "rewards", order: 40 },
  { href: "/shopping", icon: ShoppingCart, labelKey: "shopping", order: 50 },
  { href: "/recipes", icon: ChefHat, labelKey: "recipes", order: 60 },
  { href: "/meals", icon: UtensilsCrossed, labelKey: "meals", order: 70 },
  { href: "/birthdays", icon: Cake, labelKey: "birthdays", order: 80 },
  { href: "/home-automation", icon: Plug, labelKey: "homeAutomation", order: 100 },
  { href: "/news", icon: Newspaper, labelKey: "news", order: 500 },
  { href: "/settings", icon: Settings, labelKey: "settings", order: 1000 },
];

/** Every page of the navigation, in its built-in order, on a phone and on a wall. */
export const NAV_ITEMS: readonly NavPage[] = [...CORE_PAGES, ...PLUGINS.map((plugin) => plugin.navItem)].sort(
  (a, b) => a.order - b.order,
);

/** What a navigation entry's icon is drawn with: a Lucide icon, or an emoji drawn the same size. */
export type NavIcon = ComponentType<{ className?: string; size?: number; strokeWidth?: number }>;

/**
 * An entry of the navigation: one of NAV_ITEMS, named by its translation, or
 * one the household added -- a Home Assistant dashboard -- which carries its
 * own name.
 */
export type NavEntry =
  | { href: string; icon: NavIcon; labelKey: NavLabelKey; label?: undefined }
  | { href: string; icon: NavIcon; label: string; labelKey?: undefined };

/** An entry's name on screen. */
export function navEntryLabel(entry: NavEntry, tNav: (key: NavLabelKey) => string): string {
  return entry.label ?? tNav(entry.labelKey);
}

/** What the navigation calls a page, or undefined for one below it (a recipe). */
export function pageNameKey(path: string): NavLabelKey | undefined {
  return NAV_ITEMS.find((item) => item.href === path)?.labelKey;
}

/**
 * Settings pages that live under another settings page.
 *
 * The routes are flat — `/settings/caldav`, not `/settings/calendar/caldav` —
 * so the parent cannot be derived from the URL, and the back control in
 * `settings/layout.tsx` sent every sub-page to the settings root. Reaching
 * CalDAV means going Settings -> Calendar -> CalDAV, and coming back landed
 * two levels up, so the way back in had to be walked again.
 *
 * Declared rather than inferred, because the nesting is a fact about the
 * navigation and not about the paths. `/settings/calendar` is the only page
 * with children today; it links to all four of these.
 */
export const SETTINGS_PARENT_PATHS: Record<string, string> = {
  "/settings/caldav": "/settings/calendar",
  "/settings/ics": "/settings/calendar",
  "/settings/google": "/settings/calendar",
  "/settings/local-calendars": "/settings/calendar",
};

/**
 * Where the back control on a settings sub-page should go: its parent page,
 * or the settings index with the page's category open (`/settings#screens`),
 * so the way back lands where the way in started.
 */
export function settingsBackHref(pathname: string): string {
  const parent = SETTINGS_PARENT_PATHS[pathname];
  if (parent) return parent;
  const category = categoryForPath(pathname);
  return category ? `/settings#${category}` : "/settings";
}
