"use client";

import { motion, AnimatePresence } from "framer-motion";
import { WifiOff, Loader2, AlertCircle, CheckCircle2, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useOfflineQueueStatus } from "@/hooks/use-offline-queue";
import { Button } from "@/components/ui/button";

interface OfflineBannerProps {
  onSyncClick?: () => void;
  isSyncing?: boolean;
  /** The items whose changes failed for good, by name. */
  failedItems?: readonly string[];
  /** Give those changes up. */
  onDiscardClick?: () => void;
  className?: string;
}

/**
 * Banner that shows offline status and pending sync operations
 * Shows at the top of the page when:
 * - User is offline, or the server cannot be reached
 * - There are pending operations syncing
 * - There are failed operations
 */
export function OfflineBanner({
  onSyncClick,
  isSyncing = false,
  failedItems = [],
  onDiscardClick,
  className = "",
}: OfflineBannerProps) {
  const t = useTranslations("components.offline");
  const { isOnline, isConnected, pendingCount, failedCount } = useOfflineQueueStatus();

  // Determine what to show
  const showBanner = !isConnected || isSyncing || pendingCount > 0 || failedCount > 0;

  if (!showBanner) return null;

  return (
    <AnimatePresence>
      {showBanner && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.2 }}
          className={`overflow-hidden ${className}`}
        >
          {/* Offline banner */}
          {!isConnected && (
            <div className="bg-warning/90 text-warning-foreground px-4 py-2 flex items-center justify-center gap-2 text-sm font-medium">
              <WifiOff className="size-4" />
              <span>{t(isOnline ? "unreachableMessage" : "offlineMessage")}</span>
            </div>
          )}

          {/* Syncing banner */}
          {isConnected && isSyncing && (
            <div className="bg-info/90 text-info-foreground px-4 py-2 flex items-center justify-center gap-2 text-sm font-medium">
              <Loader2 className="size-4 animate-spin" />
              <span>{t("syncing", { count: pendingCount })}</span>
            </div>
          )}

          {/* Pending operations banner (online, not syncing) */}
          {isConnected && !isSyncing && pendingCount > 0 && failedCount === 0 && (
            <div className="bg-info/90 text-info-foreground px-4 py-2 flex items-center justify-between text-sm font-medium">
              <div className="flex items-center gap-2">
                <RefreshCw className="size-4" />
                <span>{t("pending", { count: pendingCount })}</span>
              </div>
              {onSyncClick && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={onSyncClick}
                  className="text-white hover:bg-white/20 h-7 px-2"
                >
                  {t("syncNow")}
                </Button>
              )}
            </div>
          )}

          {/* Failed operations banner */}
          {isConnected && failedCount > 0 && (
            <div className="bg-destructive/90 text-destructive-foreground px-4 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm font-medium">
              <div className="flex min-w-0 flex-1 basis-64 items-center gap-2">
                <AlertCircle className="size-4 shrink-0" />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {t("failed", { count: failedCount })}
                  {failedItems.length > 0 && `: ${failedItems.join(", ")}`}
                </span>
              </div>
              <div className="-mr-2 ml-auto flex shrink-0 items-center">
                {onSyncClick && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={onSyncClick}
                    className="text-destructive-foreground hover:bg-white/20 h-7 px-2"
                  >
                    {t("retry")}
                  </Button>
                )}
                {onDiscardClick && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={onDiscardClick}
                    className="text-destructive-foreground hover:bg-white/20 h-7 px-2"
                  >
                    {t("discard")}
                  </Button>
                )}
              </div>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * Sync status icon for individual items
 */
export function SyncStatusIcon({
  status,
  className = "",
}: {
  status: "synced" | "pending" | "error";
  className?: string;
}) {
  switch (status) {
    case "synced":
      return <CheckCircle2 className={`size-3 text-success ${className}`} />;
    case "pending":
      return <Loader2 className={`size-3 text-info animate-spin ${className}`} />;
    case "error":
      return <AlertCircle className={`size-3 text-destructive ${className}`} />;
  }
}
