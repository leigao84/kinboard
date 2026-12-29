"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { BellOff } from "lucide-react";
import { safeDesktopPath } from "@/lib/notifications/desktop";
import { useDeviceNotifications, useDeviceNotificationsOn, useMarkNotificationsRead } from "@/hooks/use-device-notifications";
import { useTimeFormat } from "@/hooks/use-time-format";
import { openAfresh } from "@/lib/page-memory";
import type { AreaNotification } from "@/lib/notifications/area";

/** "5 minutes ago", "yesterday"; the full date and time in the tooltip. */
export function NotificationTime({ at, className }: { at: string; className?: string }) {
  const format = useFormatter();
  const { use24Hour } = useTimeFormat();
  const date = new Date(at);
  return (
    <time
      dateTime={at}
      title={format.dateTime(date, { dateStyle: "medium", timeStyle: "short", hourCycle: use24Hour ? "h23" : "h12" })}
      className={className}
    >
      {format.relativeTime(date, new Date())}
    </time>
  );
}

/**
 * One notification as a row: its title and text, when it came, a dot while
 * unread. The whole row opens the page it is about; `onOpen` marks it read.
 */
export function NotificationRow({
  item,
  onOpen,
  className = "",
  bodyLines = 2,
}: {
  item: AreaNotification;
  onOpen: (item: AreaNotification) => void;
  className?: string;
  bodyLines?: 1 | 2;
}) {
  const t = useTranslations("notificationArea");
  const unread = !item.read_at;
  const href = safeDesktopPath(item.url);
  return (
    <Link
      href={href}
      onClick={() => {
        // An old search on that page could hide the very entry this is about.
        openAfresh(new URL(href, window.location.href).pathname);
        onOpen(item);
      }}
      data-testid="notification-row"
      data-unread={unread ? "true" : "false"}
      // shrink-0: in the bell's sheet the rows sit in a fixed-height flex
      // column, and an explicit min-height replaces a flex item's automatic
      // "no smaller than my content" minimum. Without it every row shrank
      // to 48px and its text ran over the rows below.
      className={`group flex min-h-[48px] w-full shrink-0 items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        unread ? "bg-primary/[0.06]" : ""
      } ${className}`}
    >
      <span
        className={`mt-[0.45em] size-2 shrink-0 rounded-full ${unread ? "bg-primary" : "bg-transparent"}`}
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1">
        <span className={`block break-words leading-snug ${unread ? "font-semibold" : "font-medium text-foreground/85"}`}>
          {unread && <span className="sr-only">{t("unread")}: </span>}
          {item.title}
        </span>
        {item.body && (
          // No `block` here: it is emitted after `line-clamp-*` and its
          // display wins over the clamp's -webkit-box, so the clamp did nothing.
          <span className={`mt-0.5 break-words text-sm text-muted-foreground ${bodyLines === 1 ? "line-clamp-1" : "line-clamp-2"}`}>
            {item.body}
          </span>
        )}
        <NotificationTime at={item.created_at} className="mt-0.5 block text-xs text-muted-foreground" />
      </span>
    </Link>
  );
}

/** What the area says when the device gets no notifications at all. */
export function NotificationsOff({ wall = false }: { wall?: boolean }) {
  const t = useTranslations("notificationArea");
  return (
    <div className="flex items-start gap-3 rounded-xl bg-muted/50 px-3 py-3 text-sm text-muted-foreground" data-testid="notifications-off">
      <BellOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <p>
        {wall ? t("offWall") : t("off")}{" "}
        <Link href="/settings/notifications" className="font-medium text-primary underline-offset-2 hover:underline">
          {t("offLink")}
        </Link>
      </p>
    </div>
  );
}

/**
 * This device's notifications as a list: the bell's sheet, and Settings →
 * Notifications, where they are read on a device that left the bell out of
 * its navigation (#282). Opening one marks it read; `onOpened` lets the
 * sheet close behind it.
 */
export function NotificationOverviewList({ onOpened }: { onOpened?: () => void }) {
  const t = useTranslations("notificationArea");
  const { rows, isLoading } = useDeviceNotifications();
  const on = useDeviceNotificationsOn();
  const mark = useMarkNotificationsRead();
  return (
    <>
      {on.data === false && <NotificationsOff />}
      {rows.length === 0 && !isLoading && on.data !== false && (
        <p className="px-3 py-6 text-center text-sm text-muted-foreground" data-testid="notifications-empty">{t("empty")}</p>
      )}
      {rows.map((item) => (
        <NotificationRow
          key={item.id}
          item={item}
          onOpen={(n) => {
            if (!n.read_at) mark.mutate(n.id);
            onOpened?.();
          }}
        />
      ))}
    </>
  );
}
