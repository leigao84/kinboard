"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { LayoutGrid, Settings, Star } from "lucide-react";
import Link from "@/components/intent-link";
import { NavNote } from "@/components/on-demand";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useNavBadges } from "@/hooks/use-nav-badges";
import type { NavFavourites } from "@/hooks/use-nav-favourites";
import { navEntryLabel, type NavEntry } from "@/lib/constants";
import { groupNavItems } from "@/lib/nav-groups";
import { cn } from "@/lib/utils";

/** Marks the bar the overview opened from: it stays bright and usable beside it. */
export const NAV_BAR = "data-nav-bar";

export function isCurrentPage(pathname: string, href: string): boolean {
  return pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));
}

/** Pages whose count the note under the name says already. */
const COUNT_IN_NOTE = new Set(["/todos", "/birthdays"]);

/**
 * "All pages": every page this device shows, by what it is about, opened from
 * the navigation bar and drawn right above it. Its head holds what is not a
 * page of the family's day: the favourites, light and dark, and Settings.
 *
 * "Choose favourites" turns the same tiles into switches, so choosing happens
 * where the pages are; Settings → Navigation has the same stars in its list.
 */
export function PageOverview({
  open,
  onOpenChange,
  items,
  favourites,
  phone = false,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  items: readonly NavEntry[];
  favourites: NavFavourites;
  phone?: boolean;
}) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const badges = useNavBadges();
  const [choosing, setChoosing] = useState(false);
  const groups = groupNavItems(items, favourites.arranged);
  const setOpen = (next: boolean) => {
    if (!next) setChoosing(false);
    onOpenChange(next);
  };
  const close = () => setOpen(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent
        side="bottom"
        overlayClassName="bg-black/45"
        data-testid="page-overview"
        className={cn(
          "border-border bg-card focus:outline-none",
          phone
            ? "bottom-[var(--nav-spacing)] max-h-[calc(var(--bottom-sheet-ceiling)-var(--nav-spacing))] rounded-t-3xl px-4 pb-3 pt-4"
            : "inset-x-3 bottom-[calc(var(--desktop-nav-height)+.875rem)] mx-auto max-h-[calc(var(--bottom-sheet-ceiling)-var(--desktop-nav-height)-.875rem)] max-w-[70rem] rounded-3xl border px-7 pb-6 pt-3",
        )}
        // The panel itself, not its close button: that drew a focus ring on every opening by touch.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
        }}
        // The bar beside it is not "outside": its links lead on, its button closes.
        onInteractOutside={(event) => {
          if ((event.target as Element | null)?.closest?.(`[${NAV_BAR}]`)) event.preventDefault();
        }}
      >
        <SheetHeader className={cn("mb-2 flex-row flex-wrap items-center gap-x-1 gap-y-1 space-y-0 text-left", phone ? "pr-10" : "pr-12")}>
          <SheetTitle className={cn("mr-auto font-display", phone ? "text-xl" : "text-2xl")}>{t(choosing ? "chooseFavourites" : "allPages")}</SheetTitle>
          {choosing ? (
            <Button className="min-h-11 rounded-full px-5" onClick={() => setChoosing(false)}>
              {t("favouritesDone")}
            </Button>
          ) : (
            <>
              <Button variant="ghost" className="min-h-11 gap-2 rounded-full px-3 text-muted-foreground" onClick={() => setChoosing(true)}>
                <Star className="size-5" strokeWidth={1.75} aria-hidden="true" />
                {t(phone ? "favourites" : "chooseFavourites")}
              </Button>
              <ThemeToggle />
              {items.some((item) => item.href === "/settings") && (
                <Button asChild variant="ghost" className="min-h-11 min-w-11 gap-2 rounded-full px-3 text-muted-foreground">
                  <Link href="/settings" onClick={close} aria-current={isCurrentPage(pathname, "/settings") ? "page" : undefined}>
                    <Settings className="size-5" strokeWidth={1.75} aria-hidden="true" />
                    <span className={phone ? "sr-only" : undefined}>{t("settings")}</span>
                  </Link>
                </Button>
              )}
            </>
          )}
          <SheetDescription className={choosing ? "basis-full" : "sr-only"} aria-live="polite">
            {!choosing
              ? t("allPagesHint")
              : Number.isFinite(favourites.limit)
                ? t("favouritesHint", { max: favourites.limit, count: favourites.starred.length })
                : t("favouritesHintAll")}
          </SheetDescription>
        </SheetHeader>

        {groups.map((group) => (
          <section
            key={group.key}
            aria-labelledby={`nav-group-${group.key}`}
            className={cn("border-t border-border/70 first-of-type:border-t-0", phone ? "py-1.5" : "grid grid-cols-[6.5rem_1fr] py-2.5")}
          >
            <h3 id={`nav-group-${group.key}`} className={cn("text-sm font-medium text-muted-foreground", phone ? "px-1.5 py-0.5" : "pt-[1.1rem]")}>
              {t(`groups.${group.key}`)}
            </h3>
            <ul className={cn("grid", phone ? "grid-cols-1 gap-x-1 min-[340px]:grid-cols-2" : "grid-cols-2 gap-x-2 gap-y-0.5 lg:grid-cols-3 xl:grid-cols-4")}>
              {group.items.map((item) => (
                <li key={item.href} className="min-w-0">
                  <Tile
                    item={item}
                    phone={phone}
                    choosing={choosing}
                    current={isCurrentPage(pathname, item.href)}
                    badge={COUNT_IN_NOTE.has(item.href) ? undefined : badges[item.href]}
                    favourites={favourites}
                    onNavigate={close}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </SheetContent>
    </Sheet>
  );
}

function Tile({
  item,
  phone,
  choosing,
  current,
  badge,
  favourites,
  onNavigate,
}: {
  item: NavEntry;
  phone: boolean;
  choosing: boolean;
  current: boolean;
  badge: number | undefined;
  favourites: NavFavourites;
  onNavigate(): void;
}) {
  const tNav = useTranslations("nav");
  const tCommon = useTranslations("common");
  const Icon = item.icon;
  const starred = favourites.starred.includes(item.href);
  // One height with and without a note, so nothing moves when the notes arrive.
  const className = cn(
    "flex w-full items-center rounded-2xl text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    phone ? "min-h-[46px] gap-2.5 px-1.5 py-0.5" : "min-h-[60px] gap-3.5 px-2.5 py-1.5",
    current && !choosing ? "bg-primary/10" : "hover:bg-accent",
  );
  const face = (
    <>
      <span
        className={cn(
          "grid shrink-0 place-items-center bg-primary/10 text-primary",
          phone ? "size-[34px] rounded-xl" : "size-11 rounded-2xl",
        )}
        aria-hidden="true"
      >
        <Icon className={phone ? "size-[18px]" : "size-[22px]"} strokeWidth={1.75} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block font-semibold leading-tight [overflow-wrap:anywhere]", phone ? "text-[0.9375rem]" : "text-base")}>
          {navEntryLabel(item, tNav)}
        </span>
        {!choosing && (
          <span className={cn("block truncate text-muted-foreground empty:hidden", phone ? "text-xs" : "text-sm")} data-nav-note>
            <NavNote href={item.href} />
          </span>
        )}
      </span>
    </>
  );

  if (choosing) {
    return (
      <button
        type="button"
        aria-pressed={starred}
        disabled={!starred && favourites.full}
        onClick={() => favourites.toggle(item.href)}
        className={cn(className, "disabled:opacity-60")}
      >
        {face}
        <Star className={cn("size-[22px] shrink-0", starred ? "fill-current text-primary" : "text-muted-foreground")} strokeWidth={1.75} aria-hidden="true" />
      </button>
    );
  }
  return (
    <Link href={item.href} onClick={onNavigate} aria-current={current ? "page" : undefined} className={className}>
      {face}
      {badge ? (
        <span
          className="flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-2xs font-bold tabular-nums text-primary-foreground"
          aria-label={tCommon("newEntriesAria", { count: badge })}
        >
          {badge}
        </span>
      ) : null}
    </Link>
  );
}

/** Something waits on a page the bar does not show: a child's request must not go unseen there. Open tasks are no such news. */
export function useWaitingElsewhere(shown: readonly NavEntry[], items: readonly NavEntry[]): boolean {
  const badges = useNavBadges();
  return items.some((item) => badges[item.href] && item.href !== "/todos" && !shown.some((s) => s.href === item.href));
}

export { LayoutGrid as AllPagesIcon };
