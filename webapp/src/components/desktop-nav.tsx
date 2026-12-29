"use client";

import { useLayoutEffect, useRef, useState } from "react";
import Link from "@/components/intent-link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { AllPagesIcon, isCurrentPage, PageOverview, useWaitingElsewhere } from "@/components/page-overview";
import { navEntryLabel, type NavEntry } from "@/lib/constants";
import { isNoNavPath } from "@/lib/shell-paths";
import { useVisibleNavItems } from "@/hooks/use-visible-nav-items";
import { useNavIconsOnly } from "@/hooks/use-hidden-nav-items";
import { useNavBadges } from "@/hooks/use-nav-badges";
import { useNavFavourites } from "@/hooks/use-nav-favourites";
import { cn } from "@/lib/utils";

/**
 * How many of `count` entries the bar has room for, measured: it starts with
 * all of them and leaves the last out until the row fits. Names differ in
 * length by language, and a Home Assistant dashboard is called what the
 * family calls it, so a number per screen width is only the upper limit.
 */
function useFitting(ref: React.RefObject<HTMLElement | null>, count: number, key: string): number {
  const [fit, setFit] = useState({ key, dropped: 0 });
  const dropped = fit.key === key ? fit.dropped : 0;
  const [round, setRound] = useState(0);
  useLayoutEffect(() => {
    const again = () => {
      setRound((n) => n + 1);
      setFit({ key: "", dropped: 0 });
    };
    window.addEventListener("resize", again);
    let live = true;
    document.fonts?.ready.then(() => live && again()).catch(() => undefined);
    return () => {
      live = false;
      window.removeEventListener("resize", again);
    };
  }, []);
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row || row.clientWidth === 0 || dropped >= count) return;
    if (row.scrollWidth > row.clientWidth + 1) setFit({ key, dropped: dropped + 1 });
  }, [ref, key, count, dropped, round]);
  return count - Math.min(dropped, count);
}

/**
 * The bar of a wall screen, tablet or computer: Home, this device's
 * favourites, and "All pages" for everything else. It never scrolls. A page
 * that is not a favourite stands in the bar while it is open, so the bar
 * always says where one is.
 */
export function DesktopNav() {
  const tNav = useTranslations("nav");
  const pathname = usePathname();
  const rowRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const navItems = useVisibleNavItems();
  const favourites = useNavFavourites(navItems);
  const iconsOnly = useNavIconsOnly();

  const home = navItems.find((item) => item.href === "/");
  const current = navItems.find((item) => item.href !== "/" && isCurrentPage(pathname, item.href));
  const wanted = favourites.inBar;
  const label = (item: NavEntry) => navEntryLabel(item, tNav);
  const fitting = useFitting(rowRef, wanted.length, `${iconsOnly} ${current?.href} ${wanted.map((item) => item.href + label(item)).join("|")}`);
  const pages = wanted.slice(0, fitting);
  const guest = current && !pages.some((item) => item.href === current.href) ? current : null;
  const waiting = useWaitingElsewhere(guest ? [...pages, guest] : pages, navItems);

  if (isNoNavPath(pathname)) return null;
  const close = () => setOpen(false);

  return (
    <>
      <nav
        data-nav-bar
        // Above the overview's dimming while that is open, and usable through it.
        className={cn("signature-dock pointer-events-auto fixed bottom-0 left-0 right-0 hidden border-t border-border bg-card py-3 md:block", open ? "z-[51]" : "z-50")}
        aria-label={tNav("main")}
      >
        <div ref={rowRef} className={cn("flex items-center overflow-hidden px-2", iconsOnly ? "gap-0" : "gap-1")} data-nav-row data-icons-only={iconsOnly ? "" : undefined}>
          {home && <Entry item={home} label={label(home)} active={pathname === "/"} onNavigate={close} />}
          {pages.map((item) => (
            <Entry key={item.href} item={item} label={label(item)} active={item === current} iconOnly={iconsOnly} onNavigate={close} />
          ))}
          <span className="mx-1.5 h-6 w-px shrink-0 bg-border" aria-hidden="true" />
          {guest && <Entry item={guest} label={label(guest)} active iconOnly={iconsOnly} onNavigate={close} />}
          {/* This device's notifications (RFC-026 §4); renders nothing on a wall screen. */}
          <NotificationBell variant="icon" />
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen((was) => !was)}
            data-testid="all-pages"
            className={cn(ENTRY, "px-4 lg:px-5", open ? "bg-primary/10 text-primary" : "text-foreground hover:bg-accent")}
          >
            <span className="relative">
              <AllPagesIcon className="size-4 lg:size-5" strokeWidth={1.75} aria-hidden="true" />
              {waiting && <WaitingDot />}
            </span>
            <span className="whitespace-nowrap text-sm font-medium lg:text-base">{tNav("allPages")}</span>
          </button>
        </div>
      </nav>
      <PageOverview open={open} onOpenChange={setOpen} items={navItems} favourites={favourites} />
    </>
  );
}

// 44px minimum, 48px on kiosk-width displays (KB-22).
const ENTRY =
  "relative flex min-h-[44px] shrink-0 items-center gap-2 rounded-full py-2 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring lg:min-h-[48px]";

export function WaitingDot() {
  const tNav = useTranslations("nav");
  return (
    <span className="absolute -right-1 -top-1 size-2.5 rounded-full border-2 border-card bg-primary" data-testid="waiting-elsewhere">
      <span className="sr-only">{tNav("waitingElsewhere")}</span>
    </span>
  );
}

function Entry({ item, label, active, iconOnly = false, onNavigate }: { item: NavEntry; label: string; active: boolean; iconOnly?: boolean; onNavigate(): void }) {
  const tCommon = useTranslations("common");
  const badge = useNavBadges()[item.href];
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-label={iconOnly ? label : undefined}
      title={iconOnly ? label : undefined}
      aria-current={active ? "page" : undefined}
      className={cn(
        ENTRY,
        iconOnly ? "min-w-[44px] justify-center px-2" : "px-4 lg:px-5",
        active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      <span className="relative">
        <Icon className={iconOnly ? "size-6 lg:size-7" : "size-4 lg:size-5"} strokeWidth={1.75} />
        {badge && !active ? (
          <span
            className="absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-primary px-1 text-3xs font-bold text-primary-foreground"
            aria-label={tCommon("newEntriesAria", { count: badge })}
          >
            {badge}
          </span>
        ) : null}
      </span>
      {!iconOnly && <span className="whitespace-nowrap text-sm font-medium lg:text-base">{label}</span>}
    </Link>
  );
}
