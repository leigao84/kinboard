"use client";

import { useState } from "react";
import Link from "@/components/intent-link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { WaitingDot } from "@/components/desktop-nav";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { AllPagesIcon, isCurrentPage, PageOverview, useWaitingElsewhere } from "@/components/page-overview";
import { navEntryLabel } from "@/lib/constants";
import { isNoNavPath } from "@/lib/shell-paths";
import { useNavBadges } from "@/hooks/use-nav-badges";
import { useNavFavourites } from "@/hooks/use-nav-favourites";
import { useVisibleNavItems } from "@/hooks/use-visible-nav-items";
import { cn } from "@/lib/utils";

/** The phone's bar: Home, this phone's three favourites, the bell and "All pages". */
export function MobileNav() {
  const tNav = useTranslations("nav");
  const tCommon = useTranslations("common");
  const pathname = usePathname();
  const badges = useNavBadges();
  const navItems = useVisibleNavItems();
  const favourites = useNavFavourites(navItems);
  const [open, setOpen] = useState(false);

  // Hidden under Settings → Navigation means hidden here too: navItems has only what this device shows.
  const home = navItems.find((item) => item.href === "/");
  const tabs = home ? [home, ...favourites.inBar] : favourites.inBar;
  const waiting = useWaitingElsewhere(tabs, navItems);

  if (isNoNavPath(pathname)) return null;

  // "All pages" stands for every page without a tab of its own, which would
  // otherwise leave nothing in the bar marked.
  const elsewhere = !tabs.some((item) => isCurrentPage(pathname, item.href));
  const tabClass = (active: boolean) =>
    cn(
      "relative flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
      active ? "text-primary" : "text-muted-foreground",
    );
  const nameClass = (active: boolean) => cn("max-w-full truncate px-0.5 text-3xs", active ? "font-semibold" : "font-medium");

  return (
    <>
      <nav
        data-nav-bar
        className={cn("signature-tabs pointer-events-auto fixed bottom-0 left-0 right-0 flex items-stretch border-t border-border bg-card md:hidden", open ? "z-[51]" : "z-50")}
        // Exactly --nav-spacing tall (border-box: the safe-area padding is inside it), so
        // what is placed above the nav by that variable meets it without a gap.
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)", height: "var(--nav-spacing)" }}
        aria-label={tNav("mobile")}
      >
        {tabs.map((item) => {
          const Icon = item.icon;
          const badge = badges[item.href];
          const active = isCurrentPage(pathname, item.href) && !open;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setOpen(false)}
              aria-current={isCurrentPage(pathname, item.href) ? "page" : undefined}
              aria-label={navEntryLabel(item, tNav)}
              className={tabClass(active)}
            >
              <span className="relative">
                <Icon size={23} strokeWidth={1.75} />
                {badge && !active ? (
                  <span
                    className="absolute -right-2 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-primary px-1 text-3xs font-bold text-primary-foreground"
                    aria-label={tCommon("newEntriesAria", { count: badge })}
                  >
                    {badge}
                  </span>
                ) : null}
              </span>
              <span className={nameClass(active)}>{navEntryLabel(item, tNav)}</span>
            </Link>
          );
        })}

        {/* This phone's notifications (RFC-026 §4); renders nothing on a wall screen. */}
        <NotificationBell variant="tab" />

        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((was) => !was)}
          data-testid="all-pages"
          className={tabClass(open || elsewhere)}
        >
          <span className="relative">
            <AllPagesIcon size={23} strokeWidth={1.75} aria-hidden="true" />
            {waiting && <WaitingDot />}
          </span>
          <span className={nameClass(open || elsewhere)}>{tNav("allPages")}</span>
        </button>
      </nav>
      <PageOverview phone open={open} onOpenChange={setOpen} items={navItems} favourites={favourites} />
    </>
  );
}
