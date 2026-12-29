"use client";

import { reorderWithKeys } from "@/components/settings/reorder-keys";

import { useState } from "react";
import { Reorder, useDragControls } from "framer-motion";
import { useTranslations } from "next-intl";
import { GripVertical, ListOrdered, Pin, RotateCcw, Star } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { useVisibleNavItems } from "@/hooks/use-visible-nav-items";
import { useNavFavourites } from "@/hooks/use-nav-favourites";
import { canBeFavourite, setNavFavourites } from "@/lib/nav-favourites";
import { setNavOrder, clearNavOrder } from "@/lib/nav-order";
import Link from "next/link";
import { canHideNavItem, getHiddenNavItems, setHiddenNavItems, setNavIconsOnly, setNotificationBellHidden } from "@/lib/nav-visibility";
import { useHiddenNavItems, useNavIconsOnly, useNotificationBellHidden } from "@/hooks/use-hidden-nav-items";
import { useIsWallScreen } from "@/components/notifications/notification-bell";
import { Switch } from "@/components/ui/switch";
import { useFamilyStore } from "@/stores/family-store";
import { navEntryLabel } from "@/lib/constants";

export default function NavigationSettingsPage() {
  const t = useTranslations("settings.navigation");
  const tNav = useTranslations("nav");
  const visibleItems = useVisibleNavItems(true);
  // The bar holds what the device shows, so a page switched off takes no favourite's place.
  const favourites = useNavFavourites(useVisibleNavItems());
  const hiddenItems = useHiddenNavItems();
  const iconsOnly = useNavIconsOnly();
  const bellHidden = useNotificationBellHidden();
  const wall = useIsWallScreen();
  const { device } = useFamilyStore();
  const isKiosk = device?.is_kiosk ?? false;

  // Home is not part of the arrangement: both navs pin it at the front of
  // the bar, outside the scrolling row (DesktopNav: a centred active item
  // otherwise pushed it off the left edge). Listing it as an ordinary
  // draggable row let a saved order put another item first — an order the
  // bar then silently overrode. It is shown pinned at the top instead,
  // and every order saved here starts with it.
  const homeItem = visibleItems.find((i) => i.href === "/");
  const draggableItems = visibleItems.filter((i) => i.href !== "/");

  // Local working copy. Initialized from useVisibleNavItems (which already
  // reflects the saved order); subsequent drags update local state, and
  // we persist on each commit so the bottom nav reflects the change live.
  const [order, setOrder] = useState<readonly string[]>(() =>
    draggableItems.map((i) => i.href),
  );

  // Sync if upstream visibility changes (e.g., a plugin gets toggled
  // in another tab). Only resets the order when the underlying set
  // changes — preserves an in-progress drag otherwise. Done during render,
  // so the list is never drawn in the stale order first.
  const visibleHrefs = draggableItems.map((i) => i.href);
  const visibleSet = new Set(visibleHrefs);
  const currentSet = new Set(order);
  const same =
    visibleSet.size === currentSet.size &&
    [...visibleSet].every((h) => currentSet.has(h));
  if (!same) setOrder(visibleHrefs);

  const handleReorder = (next: string[]) => {
    setOrder(next);
    setNavOrder(["/", ...next]);
  };

  const handleReset = () => {
    clearNavOrder();
    setNavFavourites(null);
    setOrder(draggableItems.map((i) => i.href));
  };

  // Map key explicitly widened to `string` — visibleItems is `typeof
  // NAV_ITEMS` whose element type carries href as a literal-union, and
  // `.get(href)` with `href: string` would otherwise fail to type-check.
  const itemsByHref = new Map<string, (typeof visibleItems)[number]>(
    visibleItems.map((i) => [i.href, i]),
  );

  return (
    <main
      id="main-content"
      className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset"
    >
      <div className="relative z-10 max-w-3xl mx-auto space-y-6">
        <PageHeader
          title={t("title")}
          icon={ListOrdered}
        />

        <p className="text-sm text-muted-foreground">{t("intro")}</p>

        <Card className="p-2">
          {homeItem && (
            <PinnedNavItemRow
              Icon={homeItem.icon}
              label={navEntryLabel(homeItem, tNav)}
              enabled={!hiddenItems.includes("/")}
            />
          )}
          <Reorder.Group
            axis="y"
            values={order as string[]}
            onReorder={handleReorder}
            className="space-y-1"
          >
            {order.map((href) => {
              const item = itemsByHref.get(href);
              if (!item) return null;
              return (
                <NavItemRow
                  key={href}
                  href={href}
                  isKiosk={isKiosk}
                  Icon={item.icon}
                  label={navEntryLabel(item, tNav)}
                  enabled={!hiddenItems.includes(href)}
                  favourite={canBeFavourite(href) ? favourites.starred.includes(href) : null}
                  favouriteLocked={hiddenItems.includes(href) || (favourites.full && !favourites.starred.includes(href))}
                  onFavouriteToggle={() => favourites.toggle(href)}
                  onMove={(event) => reorderWithKeys(event, order, href, handleReorder)}
                  onEnabledChange={(enabled) => {
                    const next = new Set(getHiddenNavItems());
                    if (enabled) next.delete(href);
                    else next.add(href);
                    setHiddenNavItems([...next]);
                  }}
                />
              );
            })}
          </Reorder.Group>
        </Card>
        <p className="text-xs text-muted-foreground">
          {t(isKiosk ? "fixedItemsHintKiosk" : "fixedItemsHint")}
        </p>

        <Card id="nav-icons-only" data-setting="nav-icons-only" className="flex items-center justify-between gap-4 p-4">
          <div>
            <p className="font-medium">{t("iconsOnly")}</p>
            <p className="text-sm text-muted-foreground">{t("iconsOnlyHint")}</p>
          </div>
          <Switch checked={iconsOnly} onCheckedChange={setNavIconsOnly} aria-label={t("iconsOnly")} />
        </Card>

        {/* A wall screen has no bell at all (RFC-026 §5), so there is nothing to switch. */}
        {!wall && (
          <Card id="notification-bell" data-setting="notification-bell" className="flex items-center justify-between gap-4 p-4">
            <div>
              <p className="font-medium">{t("notificationBell")}</p>
              <p className="text-sm text-muted-foreground">
                {t("notificationBellHint")}{" "}
                <Link href="/settings/notifications#overview" className="font-medium text-primary underline-offset-2 hover:underline">
                  {t("notificationBellLink")}
                </Link>
              </p>
            </div>
            <Switch
              checked={!bellHidden}
              onCheckedChange={(shown) => setNotificationBellHidden(!shown)}
              aria-label={t("notificationBell")}
              data-testid="notification-bell-switch"
            />
          </Card>
        )}

        <Button
          variant="outline"
          onClick={handleReset}
          className="h-auto min-h-11 w-full whitespace-normal"
        >
          <RotateCcw className="size-4 mr-2" />
          {t("reset")}
        </Button>

        <p className="text-xs text-muted-foreground">{t("perDeviceHint")}</p>
      </div>
    </main>
  );
}

/**
 * Home's row: same shape as a draggable row, but with a pin where the
 * drag handle would be — Home always sits at the front of the bar, so
 * there is nothing to arrange. Its switch is disabled (Home is in
 * ALWAYS_SHOWN_NAV_ITEMS), exactly as it was when the row was draggable.
 */
function PinnedNavItemRow({
  Icon,
  label,
  enabled,
}: {
  Icon: React.ComponentType<{ className?: string }>;
  label: string;
  enabled: boolean;
}) {
  const t = useTranslations("settings.navigation");

  return (
    <div className="flex items-center gap-2 rounded-xl bg-primary/5 pr-2 py-2 select-none mb-1 sm:gap-3">
      <span className="grid size-11 shrink-0 place-items-center text-primary" aria-hidden="true">
        <Pin className="size-4" />
      </span>
      <Icon className="size-5 shrink-0 text-primary" />
      <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{label}</span>
      <span className="text-xs text-muted-foreground">{t("homeAlwaysFirst")}</span>
      <Switch className="ml-auto" checked={enabled} disabled aria-label={t("showItem", { label })} />
    </div>
  );
}

function NavItemRow({
  href,
  Icon,
  label,
  enabled,
  isKiosk,
  favourite,
  favouriteLocked,
  onFavouriteToggle,
  onMove,
  onEnabledChange,
}: {
  href: string;
  Icon: React.ComponentType<{ className?: string }>;
  label: string;
  enabled: boolean;
  isKiosk: boolean;
  /** null: this page has no star (Settings). */
  favourite: boolean | null;
  favouriteLocked: boolean;
  onFavouriteToggle(): void;
  onMove: React.KeyboardEventHandler<HTMLButtonElement>;
  onEnabledChange: (enabled: boolean) => void;
}) {
  // Per-item dragControls + dragListener=false constrains the drag
  // affordance to the explicit handle, so taps on the row body don't
  // accidentally pick up a drag (matters on touch).
  const controls = useDragControls();
  const t = useTranslations("settings.navigation");

  return (
    <Reorder.Item
      value={href}
      dragListener={false}
      dragControls={controls}
      className="flex items-center gap-2 rounded-xl hover:bg-accent/50 pr-2 py-1 select-none sm:gap-3"
    >
      <button
        type="button"
        onPointerDown={(e) => controls.start(e)}
        onKeyDown={onMove}
        aria-keyshortcuts="ArrowUp ArrowDown"
        className="grid size-11 shrink-0 touch-none cursor-grab place-items-center rounded-xl text-muted-foreground hover:bg-muted active:cursor-grabbing"
        aria-label={`${label} · ${t("dragToReorder")}`}
      >
        <GripVertical className="size-4" />
      </button>
      <Icon className="size-5 shrink-0 text-primary" />
      <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{label}</span>
      {favourite !== null && (
        <button
          type="button"
          aria-pressed={favourite && enabled}
          disabled={favouriteLocked}
          onClick={onFavouriteToggle}
          aria-label={t("favourite", { label })}
          className="ml-auto grid size-11 shrink-0 place-items-center rounded-xl text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <Star className={favourite && enabled ? "size-5 fill-current text-primary" : "size-5"} strokeWidth={1.75} />
        </button>
      )}
      <Switch className={favourite === null ? "ml-auto" : undefined} checked={enabled} onCheckedChange={onEnabledChange} disabled={!canHideNavItem(href, isKiosk)} aria-label={t("showItem", { label })} />
    </Reorder.Item>
  );
}
