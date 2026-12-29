"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Bell, CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useOwnDeviceLayout } from "@/hooks/use-layouts";
import { useDeviceNotifications, useMarkNotificationsRead } from "@/hooks/use-device-notifications";
import { useNotificationBellHidden } from "@/hooks/use-hidden-nav-items";
import { useFamilyStore } from "@/stores/family-store";
import { NotificationOverviewList } from "./notification-list";

/**
 * Whether this screen is a wall screen. The live device row first (the
 * store's copy can be stale), the store while it loads.
 */
export function useIsWallScreen(): boolean {
  const device = useFamilyStore((s) => s.device);
  const own = useOwnDeviceLayout();
  return own.data?.isKiosk ?? device?.is_kiosk ?? false;
}

/**
 * The bell of a personal device (RFC-026 §4): this device's notifications
 * with an unread count, a sheet with the list, "mark all read". In the
 * navigation bar, the app's only chrome on every page: a tab on a phone, an
 * icon at the end of the bar on a wider screen. Never on a wall screen,
 * where children would poke it (§5), and not where this device switched it
 * off under Settings → Navigation (#282); the same list is then read under
 * Settings → Notifications.
 */
export function NotificationBell({ variant }: { variant: "tab" | "icon" }) {
  const t = useTranslations("notificationArea");
  const wall = useIsWallScreen();
  const [open, setOpen] = useState(false);
  const hidden = useNotificationBellHidden();
  const { unread } = useDeviceNotifications();
  const mark = useMarkNotificationsRead();

  if (wall || hidden) return null;

  const label = unread > 0 ? t("bellAria", { count: unread }) : t("title");
  const badge = unread > 0 && (
    <span
      data-testid="notification-bell-count"
      className={`absolute flex h-4 min-w-[16px] items-center justify-center rounded-full bg-primary px-1 text-3xs font-bold tabular-nums text-primary-foreground ${
        variant === "tab" ? "-right-2 -top-1.5" : "-right-1 -top-1"
      }`}
      aria-hidden="true"
    >
      {unread > 99 ? "99+" : unread}
    </span>
  );

  return (
    <>
      {variant === "tab" ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={label}
          data-testid="notification-bell"
          className="relative flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 text-muted-foreground transition-colors"
        >
          <span className="relative">
            <Bell size={23} strokeWidth={1.75} />
            {badge}
          </span>
          <span className="text-3xs font-medium">{t("tab")}</span>
        </button>
      ) : (
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={label}
          title={t("title")}
          data-testid="notification-bell"
          className="relative min-h-[44px] min-w-[44px] text-muted-foreground lg:min-h-[48px] lg:min-w-[48px]"
        >
          <Bell className="size-5" strokeWidth={1.75} />
          {badge}
        </Button>
      )}

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="center"
          className={`flex flex-col gap-3 border-border bg-card ${
            // A phone's sheet stays under the live safety banner and the top inset (sheet.tsx), and its
            // last row clears the home indicator. 85vh alone let a two-line alarm cover the title and close button.
            variant === "tab"
              ? "max-h-[min(85dvh,var(--bottom-sheet-ceiling))] pb-[max(1.5rem,env(safe-area-inset-bottom))]"
              : "sm:max-w-md"
          }`}
          data-testid="notification-sheet"
        >
          <SheetHeader>
            <div className="flex items-center justify-between gap-3 pr-8">
              <SheetTitle>{t("title")}</SheetTitle>
              {unread > 0 && (
                <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => mark.mutate(null)} data-testid="notifications-mark-all">
                  <CheckCheck className="size-4" aria-hidden="true" />
                  {t("markAllRead")}
                </Button>
              )}
            </div>
            <SheetDescription>{t("description")}</SheetDescription>
          </SheetHeader>
          <div className="-mx-2 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pb-2">
            <NotificationOverviewList onOpened={() => setOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
