import type { ComponentType } from "react";
import { categoryForPath } from "@/lib/settings-search/registry";
import {
  Home,
  CalendarDays,
  GraduationCap,
  CheckSquare,
  ShoppingCart,
  ChefHat,
  UtensilsCrossed,
  Cake,
  StickyNote,
  Plug,
  Zap,
  Car,
  Video,
  Images,
  LineChart,
  Newspaper,
  Settings,
  PiggyBank,
  Music,
  Gift,
  Gamepad2,
  Clapperboard,
} from "lucide-react";

/**
 * Unified navigation items shared by mobile and desktop navs.
 * `labelKey` resolves to messages/{locale}.json under the `nav.*` namespace.
 */
export const NAV_ITEMS = [
  { href: "/", icon: Home, labelKey: "home" },
  { href: "/calendar", icon: CalendarDays, labelKey: "calendar" },
  { href: "/schedule", icon: GraduationCap, labelKey: "schedule" },
  { href: "/todos", icon: CheckSquare, labelKey: "todos" },
  // Shown only once a child has a creature (RFC-017 §8.1, useVisibleNavItems).
  { href: "/rewards", icon: Gift, labelKey: "rewards" },
  { href: "/shopping", icon: ShoppingCart, labelKey: "shopping" },
  { href: "/recipes", icon: ChefHat, labelKey: "recipes" },
  { href: "/meals", icon: UtensilsCrossed, labelKey: "meals" },
  { href: "/birthdays", icon: Cake, labelKey: "birthdays" },
  { href: "/notes", icon: StickyNote, labelKey: "notes" },
  { href: "/home-automation", icon: Plug, labelKey: "homeAutomation" },
  { href: "/energy", icon: Zap, labelKey: "energy" },
  { href: "/vehicles", icon: Car, labelKey: "vehicles" },
  { href: "/stonks", icon: LineChart, labelKey: "stonks" },
  { href: "/pocket-money", icon: PiggyBank, labelKey: "pocketMoney" },
  { href: "/cameras", icon: Video, labelKey: "cameras" },
  { href: "/photos", icon: Images, labelKey: "photos" },
  { href: "/media", icon: Music, labelKey: "media" },
  { href: "/games", icon: Gamepad2, labelKey: "games" },
  { href: "/videos", icon: Clapperboard, labelKey: "videos" },
  { href: "/news", icon: Newspaper, labelKey: "news" },
  { href: "/settings", icon: Settings, labelKey: "settings" },
] as const;

/** One of NAV_ITEMS' translated names. */
export type NavLabelKey = (typeof NAV_ITEMS)[number]["labelKey"];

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
  return entry.label ?? tNav(entry.labelKey as NavLabelKey);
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
