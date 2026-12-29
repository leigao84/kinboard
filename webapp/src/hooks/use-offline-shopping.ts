"use client";

import { useKeepRemoteImages } from "./use-keep-remote-images";
import { useMemo, useCallback, useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ShoppingItem } from "@/types/database";
import { generateOperationId, type OfflineOperationType, type OfflineQueueOperation } from "@/types/offline";
import { queryKeys, requireFamilyId, useShoppingItems } from "./use-queries";
import { useOfflineCachedQuery } from "./use-offline-cache";
import {
  changeArrived,
  dropChanges,
  hasQueuedChanges,
  keepChange,
  queueChange,
  queuedChangesFor,
  useOfflineQueue,
} from "./use-offline-queue";
import { useServerConnection } from "./use-online-status";
import { useFamilyStore } from "@/stores/family-store";
import { createClient } from "@/lib/db/client";
import { safeRandomUUID } from "@/lib/uuid";
import { canReachServer, checkServer, reportServerUnreachable } from "@/lib/server-connection";
import { isUnanswered, sendShoppingChange, withQueuedChanges, type ItemAsSeen, type OfflineShoppingItem } from "@/lib/shopping-sync";

export type { OfflineShoppingItem };

/**
 * Hook to get shopping items with offline cache support: the server's (or the
 * offline copy's) list with the changes that are still in the queue on top.
 */
export function useOfflineShoppingItems() {
  const { family } = useFamilyStore();
  const familyId = family?.id ?? "";
  const { queueStats, operations } = useOfflineQueue();
  const { isConnected } = useServerConnection();
  const db = createClient();

  // Use offline-cached query instead of raw useShoppingItems
  const {
    data: serverItems,
    isLoading,
    error,
    refetch,
    refetchFromServer,
    isFromCache,
  } = useOfflineCachedQuery<ShoppingItem[]>(
    queryKeys.shoppingItems(familyId),
    async () => {
      const { data, error, status } = await db
        .from("shopping_items")
        .select("*")
        .eq("family_id", requireFamilyId(family))
        .order("created_at", { ascending: false })
        // Not asked again from in here: the offline copy is shown meanwhile,
        // and the list is fetched when the server answers again (below).
        .retry(false);

      if (error) {
        if (isUnanswered(status)) reportServerUnreachable();
        throw error;
      }
      return (data ?? []) as ShoppingItem[];
    },
    {
      table: "shopping_items",
      enabled: !!familyId,
      gcTime: 60 * 60 * 1000, // Keep shopping data cached for 1 hour
    }
  );

  // Say so within seconds of opening the list out of reach of the server, not
  // only once a change has failed to arrive.
  useEffect(() => {
    void checkServer();
  }, []);

  // In reach again: what the others changed meanwhile.
  const wasConnected = useRef(isConnected);
  useEffect(() => {
    if (isConnected && !wasConnected.current) void refetch();
    wasConnected.current = isConnected;
  }, [isConnected, refetch]);

  // Pictures taken from the web are brought onto this server in the
  // background. Only rows the server has.
  useKeepRemoteImages("shopping", isFromCache ? null : serverItems, ["shopping"]);

  const items = useMemo(() => withQueuedChanges(serverItems ?? [], operations), [serverItems, operations]);

  const hasPendingSync = queueStats.pendingCount > 0 || queueStats.failedCount > 0;

  return {
    items,
    isLoading,
    error,
    refetch,
    refetchFromServer,
    isFromCache,
    hasPendingSync,
    pendingCount: queueStats.pendingCount,
    failedCount: queueStats.failedCount,
  };
}

/**
 * The list for the Home cards: the server's rows with the changes that are
 * still in the queue on top, so Home and the shopping page show the same.
 */
export function useShoppingItemsWithQueue() {
  const { data, isLoading, isError } = useShoppingItems();
  const { operations } = useOfflineQueue();
  const items = useMemo(() => data && withQueuedChanges(data, operations), [data, operations]);
  return { items, isLoading, isError };
}

/** How long a change may take before it is put in the queue instead. */
const SEND_TIMEOUT_MS = 5_000;

/** `sent` is false when the change waits in the queue. */
interface ChangeResult {
  sent: boolean;
  item?: ShoppingItem;
}

/**
 * Make one change to the list. It goes into the queue first, where the list
 * shows it at once and closing the app does not lose it, and is sent straight
 * away when the server is in reach. Nobody answering leaves it in the queue;
 * the server refusing it takes it back out and throws.
 */
function useShoppingChange() {
  const { family, device } = useFamilyStore();
  const { processQueue } = useOfflineQueue();
  const queryClient = useQueryClient();

  return useCallback(
    async (type: OfflineOperationType, id: string, payload: Record<string, unknown>): Promise<ChangeResult> => {
      const familyId = requireFamilyId(family);
      const earlier = queuedChangesFor(familyId, id);

      // Added and deleted again before it was ever sent: nothing to say.
      if (type === "delete" && earlier.some((op) => op.type === "create" && op.status === "pending" && !op.attempted)) {
        await dropChanges(familyId, earlier.map((op) => op.id));
        return { sent: false };
      }

      // Behind a change to the same item that has not arrived yet, or that one
      // would arrive last and win.
      const sending = canReachServer() && earlier.length === 0;
      const data: OfflineQueueOperation["data"] =
        type === "create" ? { localId: id, payload } : { serverId: id, payload };
      const { operation, stored } = await queueChange({ type, familyId, data, sending });

      if (!sending) {
        if (!stored) {
          await dropChanges(familyId, [operation.id]);
          throw new Error("This browser cannot keep changes offline");
        }
        if (canReachServer()) void processQueue();
        return { sent: false };
      }

      const result = await sendShoppingChange(operation, { timeoutMs: SEND_TIMEOUT_MS, deviceId: device?.id });
      if (result.kind === "unanswered") {
        reportServerUnreachable();
        if (stored) {
          await keepChange(operation);
          return { sent: false };
        }
      }
      if (result.kind === "done") await changeArrived(queryClient, operation, [operation.id]);
      else await dropChanges(familyId, [operation.id]);
      void queryClient.invalidateQueries({ queryKey: queryKeys.shoppingItems(familyId) });
      if (result.kind === "done") return { sent: true, item: result.row };
      throw new Error(result.kind === "gone" ? "The item is no longer on the list" : result.error);
    },
    [family, device?.id, processQueue, queryClient],
  );
}

// `networkMode: "always"` on all of them: React Query otherwise holds a
// mutation back in memory while the browser is offline, so the change never
// got as far as the queue and was gone when the app was closed.

/**
 * Create shopping item with offline support. The id is made here, so sending
 * it a second time cannot add it twice.
 */
export function useOfflineCreateShoppingItem() {
  const change = useShoppingChange();
  return useMutation({
    networkMode: "always",
    mutationFn: ({ id = safeRandomUUID(), ...item }: Partial<ShoppingItem> & { name: string }) => change("create", id, item),
  });
}

/**
 * Update shopping item with offline support
 */
export function useOfflineUpdateShoppingItem() {
  const change = useShoppingChange();
  return useMutation({
    networkMode: "always",
    mutationFn: ({ id, ...updates }: Partial<ShoppingItem> & { id: string }) => change("update", id, updates),
  });
}

/**
 * Delete shopping item with offline support
 */
export function useOfflineDeleteShoppingItem() {
  const change = useShoppingChange();
  return useMutation({
    networkMode: "always",
    mutationFn: (id: string) => change("delete", id, {}),
  });
}

/**
 * Toggle shopping item checked status with offline support
 */
export function useOfflineToggleShoppingItem() {
  const updateMutation = useOfflineUpdateShoppingItem();

  return useMutation({
    networkMode: "always",
    mutationFn: async ({ id, checked }: { id: string; checked: boolean }) => {
      return updateMutation.mutateAsync({ id, checked });
    },
  });
}

/**
 * Change an item only if it is still open and as it was `seen`. False when it
 * is not, or when that cannot be found out now; nothing is put in the queue,
 * because by the time it is sent the item may have changed. When the answer
 * gets lost the change may have been made all the same.
 */
export function useUpdateShoppingItemIfUnchanged() {
  const { family } = useFamilyStore();
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: async ({ id, seen, update }: { id: string; seen: ItemAsSeen; update: Partial<ShoppingItem> }) => {
      const familyId = requireFamilyId(family);
      if (!canReachServer() || queuedChangesFor(familyId, id).length > 0) return false;
      const operation: OfflineQueueOperation = {
        id: generateOperationId(),
        type: "update",
        table: "shopping_items",
        timestamp: Date.now(),
        familyId,
        data: { serverId: id, payload: update },
        retryCount: 0,
        status: "syncing",
      };
      const result = await sendShoppingChange(operation, { timeoutMs: SEND_TIMEOUT_MS, onlyIf: seen });
      if (result.kind === "unanswered") reportServerUnreachable();
      if (result.kind === "done") await changeArrived(queryClient, operation, []);
      void queryClient.invalidateQueries({ queryKey: queryKeys.shoppingItems(familyId) });
      return result.kind === "done";
    },
  });
}

/**
 * Convenience hook that returns all offline-aware shopping operations
 */
export function useOfflineShopping() {
  const familyId = useFamilyStore((s) => s.family?.id);
  const {
    items,
    isLoading,
    error,
    refetch,
    refetchFromServer,
    isFromCache,
    hasPendingSync,
    pendingCount,
    failedCount,
  } = useOfflineShoppingItems();

  const createItem = useOfflineCreateShoppingItem();
  const updateItem = useOfflineUpdateShoppingItem();
  const updateIfUnchanged = useUpdateShoppingItemIfUnchanged();
  const deleteItem = useOfflineDeleteShoppingItem();
  const toggleItem = useOfflineToggleShoppingItem();

  // "Online" for the pages means the server can be reached.
  const { isConnected: isOnline } = useServerConnection();
  const { processQueue, isSyncing, clearFailedOperations } = useOfflineQueue();

  const syncNow = useCallback(async () => {
    if (isOnline && hasPendingSync) {
      // The banner's Sync now / Retry: rows that used up their retries go too.
      await processQueue({ retryFailed: true });
      await refetch();
    }
  }, [isOnline, hasPendingSync, processQueue, refetch]);

  /**
   * Fetch the list again and say what it is worth: "current", "waiting" when
   * a change of this device is not on the server, "unread" without an answer.
   */
  const checkUpToDate = useCallback(async (): Promise<"current" | "waiting" | "unread"> => {
    const answered = await refetchFromServer();
    if (familyId && hasQueuedChanges(familyId)) return "waiting";
    return answered ? "current" : "unread";
  }, [familyId, refetchFromServer]);

  // The changes that failed for good, by the name of the item.
  const failedItems = useMemo(
    () => [...new Set(items.filter((item) => item._syncStatus === "error").map((item) => item.name))],
    [items],
  );
  const discardFailed = useCallback(async () => {
    await clearFailedOperations();
    await refetch();
  }, [clearFailedOperations, refetch]);

  return {
    items,
    isLoading,
    error,
    isOnline,
    isSyncing,
    isFromCache,
    hasPendingSync,
    pendingCount,
    failedCount,
    createItem,
    updateItem,
    updateIfUnchanged,
    isAdding: createItem.isPending || updateIfUnchanged.isPending,
    deleteItem,
    toggleItem,
    refetch,
    syncNow,
    checkUpToDate,
    failedItems,
    discardFailed,
  };
}
