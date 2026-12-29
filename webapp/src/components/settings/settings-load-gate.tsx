"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ErrorState } from "@/components/error-state";
import { Skeleton } from "@/components/ui/skeleton";

/** What the gate needs of a query. */
export interface SettingRead {
  data: unknown;
  /** 0 until the first answer. Tells a hook that hands out an empty list meanwhile (useRooms, useCatalogue) from one that has read it. */
  dataUpdatedAt?: number;
  isError: boolean;
  fetchStatus: string;
  refetch: () => unknown;
}

/** Nothing has been read yet, whatever the hook shows meanwhile. */
export const isUnread = (q: SettingRead) => q.data === undefined || q.dataUpdatedAt === 0;

/** Not read, and not about to be: the read failed or waits for the network. */
export const readFailed = (q: SettingRead) => isUnread(q) && (q.isError || q.fetchStatus === "paused");

/**
 * Controls that save a whole settings value, shown only once that value has
 * been read (lib/setting-read.ts), and lists that
 * would otherwise pass for empty. Until then a skeleton; when the read failed,
 * or waits for the network, what happened and a retry. A failed refetch keeps
 * the controls: the value read before is still there.
 */
export function SettingsLoadGate({ queries, children }: { queries: SettingRead[]; children?: ReactNode }) {
  const t = useTranslations("common");
  const unread = queries.filter(isUnread);
  if (unread.length === 0) return children;
  if (unread.some(readFailed)) {
    return (
      <ErrorState
        title={t("settingsNotReadTitle")}
        message={t("settingsNotReadBody")}
        onRetry={() => unread.forEach((q) => void q.refetch())}
      />
    );
  }
  return (
    <div className="space-y-4" data-testid="settings-loading">
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-48 w-full rounded-xl" />
    </div>
  );
}
