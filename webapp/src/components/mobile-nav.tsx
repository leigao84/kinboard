"use client";

import { useMemo, useState } from "react";
import Link from "@/components/intent-link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Home, CalendarDays, ShoppingCart, MoreHorizontal } from "lucide-react";
import { isNoNavPath, navEntryLabel } from "@/lib/constants";
import { useNavBadges } from "@/hooks/use-nav-badges";
import { useVisibleNavItems } from "@/hooks/use-visible-nav-items";
import { useHiddenNavItems } from "@/hooks/use-hidden-nav-items";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { ThemeToggle } from "@/components/theme-toggle";
import { NotificationBell } from "@/components/notifications/notification-bell";

const FIXED_HREFS = new Set(["/", "/calendar", "/shopping"]);

export function MobileNav() {
  const tNav = useTranslations("nav");
  const tCommon = useTranslations("common");
  const pathname = usePathname();
  const badges = useNavBadges();
  const navItems = useVisibleNavItems();
  const hiddenItems = useHiddenNavItems();
  const [moreOpen, setMoreOpen] = useState(false);

  // Remaining routes for the "Mehr" sheet: everything visible that isn't a
  // fixed tab, in the per-device order useVisibleNavItems already applied.
  const moreItems = useMemo(
    () => navItems.filter((item) => !FIXED_HREFS.has(item.href)),
    [navItems]
  );

  const startActive = pathname === "/";
  const calendarActive = pathname === "/calendar" || pathname.startsWith("/calendar/");
  const shoppingActive = pathname === "/shopping" || pathname.startsWith("/shopping/");

  if (isNoNavPath(pathname)) {
    return null;
  }

  const tabClass = (active: boolean) =>
    `relative flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 transition-colors ${
      active ? "text-primary" : "text-muted-foreground"
    }`;

  // Hidden means hidden on every form factor. These three are laid out by
  // hand rather than read from navItems, so without this filter a surface
  // switched off in Settings → Navigation on a kiosk would vanish from a wide
  // screen and stay put on a narrow one. Home is never in hiddenItems: it is
  // the way back (see canHideNavItem).
  const fixedTabs = [
    { href: "/", icon: Home, labelKey: "home", active: startActive },
    { href: "/calendar", icon: CalendarDays, labelKey: "calendar", active: calendarActive },
    { href: "/shopping", icon: ShoppingCart, labelKey: "shopping", active: shoppingActive },
  ].filter((tab) => !hiddenItems.includes(tab.href));
  // More stands for every page without a tab of its own -- including one
  // whose tab is hidden, reached from a widget or a link, which would
  // otherwise leave nothing in the bar marked.
  const moreActive = !fixedTabs.some((tab) => tab.active);

  return (
    <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
      <nav
        className="signature-tabs md:hidden fixed bottom-0 left-0 right-0 z-50 flex items-stretch border-t border-border bg-card"
        // Exactly --nav-spacing tall (border-box: the safe-area padding is inside it), so
        // what is placed above the nav by that variable meets it without a gap.
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)", height: "var(--nav-spacing)" }}
        aria-label={tNav("mobile")}
      >
        {fixedTabs.map((tab) => {
          const Icon = tab.icon;
          const badge = badges[tab.href];
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={tab.active ? "page" : undefined}
              aria-label={tNav(tab.labelKey)}
              className={tabClass(tab.active)}
            >
              <span className="relative">
                <Icon size={23} strokeWidth={1.75} />
                {badge && !tab.active && (
                  <span
                    className="absolute -right-2 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-primary px-1 text-3xs font-bold text-primary-foreground"
                    aria-label={tCommon("newEntriesAria", { count: badge })}
                  >
                    {badge}
                  </span>
                )}
              </span>
              <span className={`text-3xs ${tab.active ? "font-semibold" : "font-medium"}`}>
                {tNav(tab.labelKey)}
              </span>
            </Link>
          );
        })}

        {/* This phone's notifications (RFC-026 §4); renders nothing on a wall screen. */}
        <NotificationBell variant="tab" />

        <SheetTrigger asChild>
          <button
            type="button"
            aria-label={tNav("more")}
            className={tabClass(moreActive)}
          >
            <MoreHorizontal size={23} strokeWidth={1.75} />
            <span className={`text-3xs ${moreActive ? "font-semibold" : "font-medium"}`}>
              {tNav("more")}
            </span>
          </button>
        </SheetTrigger>
      </nav>

      <SheetContent side="bottom" className="max-h-[min(80vh,var(--bottom-sheet-ceiling))] overflow-y-auto rounded-t-2xl bg-card border-border">
        <SheetHeader>
          {/* The theme toggle lives only in DesktopNav, which is `hidden md:block`
              — so on a phone the control exists in the DOM but is never visible,
              and light/dark can only be reached via Settings → Design (audit
              KB-33). The "More" sheet is the phone's equivalent surface. */}
          <div className="flex items-center justify-between gap-3">
            <SheetTitle>{tNav("more")}</SheetTitle>
            <ThemeToggle />
          </div>
        </SheetHeader>
        <ul className="mt-4 grid grid-cols-1 gap-2 pb-2 min-[380px]:grid-cols-2">
          {moreItems.map((item) => {
            const Icon = item.icon;
            const badge = badges[item.href];
            const active =
              pathname === item.href ||
              (item.href !== "/" && pathname.startsWith(item.href + "/"));
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  prefetch={false}
                  onClick={() => setMoreOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-[56px] w-full items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    active ? "border-primary/30 bg-primary/10 text-primary" : "border-border bg-card text-foreground hover:bg-accent"
                  }`}
                >
                  <Icon size={22} strokeWidth={1.75} className="shrink-0" />
                  <span className="min-w-0 flex-1 text-sm font-medium leading-snug [overflow-wrap:anywhere]">
                    {navEntryLabel(item, tNav)}
                  </span>
                  {badge && (
                    <span className="ml-auto flex h-5 min-w-[20px] items-center justify-center rounded-full bg-primary px-1.5 text-2xs font-bold text-primary-foreground tabular-nums">
                      {badge}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </SheetContent>
    </Sheet>
  );
}
