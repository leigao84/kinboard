"use client";

import { useEffect, useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  OfflineQueueOperation,
  generateOperationId,
} from "@/types/offline";
import {
  addToQueue,
  getAllOperations,
  getPendingOperations,
  drainableOperations,
  supersededBy,
  updateQueueOperation,
  removeFromQueue,
  queueStatsOf,
  mergeOperations,
  updateLastSyncTime,
  recoverStaleSyncing,
  STALE_SYNCING_MS,
  cacheQueryData,
  getCachedQueryData,
} from "@/lib/offline-db";
import { applyShoppingChange, sendShoppingChange } from "@/lib/shopping-sync";
import { reportServerUnreachable } from "@/lib/server-connection";
import { useServerConnection } from "./use-online-status";
import { useFamilyStore } from "@/stores/family-store";
import { queryKeys } from "./use-queries";
import type { ShoppingItem } from "@/types/database";

/** Refusals after which a change is marked failed and waits for the banner's Retry. */
const MAX_RETRIES = 3;
/** The wait after a drain that left something behind; doubles each time. */
const RETRY_DELAY_MS = 2_000;
const SLOWEST_RETRY_MS = 60_000;
/** Patient: with one bar of reception an answer may take a while, and nobody is waiting for it. */
const SEND_TIMEOUT_MS = 15_000;

/**
 * Families currently being drained, shared by every hook instance, so that
 * two of them never send the same rows. Other tabs are kept out by a Web Lock
 * where the browser has them (withDrainLock); where it has none (plain http),
 * two tabs may send a change twice, which is harmless (lib/shopping-sync.ts).
 */
const drainingFamilies = new Set<string>();

/**
 * Told after a drain that sent something, whichever hook instance ran it.
 * The shopping pages use this to ask Bring! for a sync once offline changes
 * have reached the database.
 */
type DrainListener = (familyId: string, syncedCount: number) => void;
const drainListeners = new Set<DrainListener>();

export function onQueueDrained(listener: DrainListener): () => void {
  drainListeners.add(listener);
  return () => {
    drainListeners.delete(listener);
  };
}

// ── the queue, as every component on the page sees it ───────────────────────

interface QueueView {
  familyId: string | null;
  operations: OfflineQueueOperation[];
  draining: boolean;
}

const EMPTY: QueueView = { familyId: null, operations: [], draining: false };
let view: QueueView = EMPTY;
/** Bumped by every change, so a slower read of the store never undoes a newer one. */
let revision = 0;
const viewListeners = new Set<() => void>();

function publish(next: Partial<QueueView>): void {
  view = { ...view, ...next };
  for (const listener of viewListeners) listener();
}

const subscribeView = (listener: () => void) => {
  viewListeners.add(listener);
  return () => {
    viewListeners.delete(listener);
  };
};

const operationsOf = (familyId: string) => (view.familyId === familyId ? view.operations : []);

/** Read the stored queue into the view. */
async function refreshQueue(familyId: string): Promise<void> {
  const started = ++revision;
  try {
    const operations = await getAllOperations(familyId);
    if (started === revision) publish({ familyId, operations });
  } catch (error) {
    console.error("Failed to read the offline queue:", error);
  }
}

let lastTimestamp = 0;

/**
 * Put a change in the queue. It shows on the list at once; `stored` is false
 * when the browser would not keep it (IndexedDB refused), so it only lives as
 * long as this page.
 */
export async function queueChange(
  operation: Pick<OfflineQueueOperation, "type" | "familyId" | "data"> & { sending: boolean },
): Promise<{ operation: OfflineQueueOperation; stored: boolean }> {
  const { sending, ...change } = operation;
  // Strictly later than the one before it: two changes in one millisecond
  // still have an order.
  lastTimestamp = Math.max(Date.now(), lastTimestamp + 1);
  const op: OfflineQueueOperation = {
    ...change,
    id: generateOperationId(),
    table: "shopping_items",
    timestamp: lastTimestamp,
    retryCount: 0,
    status: sending ? "syncing" : "pending",
    ...(sending ? { attempted: true, syncStartedAt: Date.now() } : {}),
  };
  revision++;
  publish({ familyId: op.familyId, operations: [...operationsOf(op.familyId), op] });
  try {
    await addToQueue(op);
    await refreshQueue(op.familyId);
    return { operation: op, stored: true };
  } catch (error) {
    console.error("Failed to store an offline change:", error);
    return { operation: op, stored: false };
  }
}

/** Take changes out of the queue: they arrived, or are not wanted any more. */
export async function dropChanges(familyId: string, ids: readonly string[]): Promise<void> {
  revision++;
  publish({ operations: view.operations.filter((op) => !ids.includes(op.id)) });
  try {
    for (const id of ids) await removeFromQueue(id);
  } catch (error) {
    console.error("Failed to clear the offline queue:", error);
  }
  await refreshQueue(familyId);
}

/** A change nobody answered goes back in line. */
export async function keepChange(op: OfflineQueueOperation): Promise<void> {
  await updateQueueOperation(op.id, { status: "pending", syncStartedAt: undefined });
  await refreshQueue(op.familyId);
}

/** Whether anything is left to send, waiting or refused: as of now, not of the last render. */
export const hasQueuedChanges = (familyId: string): boolean => operationsOf(familyId).length > 0;

/** The changes to one item that are still in the queue. */
export function queuedChangesFor(familyId: string, itemId: string): OfflineQueueOperation[] {
  return operationsOf(familyId).filter((op) => (op.data.serverId || op.data.localId) === itemId);
}

/**
 * A change arrived: write it into the list this page and the offline copy
 * hold, before it leaves the queue. Otherwise the item would jump back to
 * what it was until the list has been fetched again.
 */
async function foldIntoList(queryClient: QueryClient, op: OfflineQueueOperation): Promise<void> {
  const queryKey = queryKeys.shoppingItems(op.familyId);
  if (queryClient.getQueryData(queryKey)) {
    // A fetch under way may have read the list before the change got there.
    void queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<ShoppingItem[]>(queryKey, (rows) => rows && applyShoppingChange(rows, op));
  }
  const cacheKey = JSON.stringify(queryKey);
  try {
    const cached = await getCachedQueryData<ShoppingItem[]>(cacheKey);
    if (cached) await cacheQueryData(cacheKey, "shopping_items", applyShoppingChange(cached.data, op));
  } catch {
    // No offline copy to keep up to date.
  }
}

/**
 * A change arrived: into the list with it, and out of the queue, together
 * with what it makes of older changes to the same item that had failed.
 * `ids`: every row it was sent for.
 */
export async function changeArrived(queryClient: QueryClient, op: OfflineQueueOperation, ids: readonly string[]): Promise<void> {
  await foldIntoList(queryClient, op);
  let dropped: string[] = [];
  try {
    const older = supersededBy(op, (await getAllOperations(op.familyId)).filter(({ id }) => !ids.includes(id)));
    for (const { id, data } of older.trimmed) await updateQueueOperation(id, { data });
    // On screen too, before the newer change goes: else the old value shows until the next read.
    if (older.trimmed.length > 0) await refreshQueue(op.familyId);
    dropped = older.dropped;
  } catch (error) {
    console.error("Failed to clear older changes from the offline queue:", error);
  }
  await dropChanges(op.familyId, [...dropped, ...ids]);
}

// ── sending ─────────────────────────────────────────────────────────────────

let unfinishedDrains = 0;
let nextDrainAt = 0;

/** Run `work` unless another tab of this browser is draining the same queue. */
async function withDrainLock(familyId: string, work: () => Promise<void>): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.locks) return work();
  await navigator.locks.request(`tiedenwerk-offline-queue-${familyId}`, { ifAvailable: true }, async (lock) => {
    if (lock) await work();
  });
}

interface DrainContext {
  familyId: string;
  deviceId: string | undefined;
  queryClient: QueryClient;
  /** Also send the rows that have used up their retries: only when someone asked (the banner's Retry). */
  retryFailed: boolean;
}

async function drain({ familyId, deviceId, queryClient, retryFailed }: DrainContext): Promise<void> {
  // Rows a closed page left on "syncing" go back in line first.
  await recoverStaleSyncing(familyId);

  const pending = await getPendingOperations(familyId, { retryFailed });
  const { operations, discarded } = mergeOperations(pending);

  // Rows that merged away to nothing — an item created and deleted while
  // offline never reached the server, so there's nothing to send, but the
  // rows still have to leave the queue.
  if (discarded.length > 0) await dropChanges(familyId, discarded);

  let syncedCount = 0;
  let unfinished = false;
  for (const operation of operations) {
    // Every row this operation stands in for, not just the survivor.
    const sourceIds = operation.mergedFrom ?? [operation.id];
    for (const id of sourceIds) {
      await updateQueueOperation(id, { status: "syncing", syncStartedAt: Date.now(), attempted: true });
    }
    await refreshQueue(familyId);

    const result = await sendShoppingChange(operation, { timeoutMs: SEND_TIMEOUT_MS, deviceId });

    if (result.kind === "done" || result.kind === "gone") {
      await changeArrived(queryClient, operation, sourceIds);
      syncedCount++;
      continue;
    }

    unfinished = true;
    // Not reaching the server is not the change's fault and does not count
    // against it.
    const retryCount = operation.retryCount + (result.kind === "refused" ? 1 : 0);
    for (const id of sourceIds) {
      await updateQueueOperation(id, {
        status: retryCount >= MAX_RETRIES ? "failed" : "pending",
        retryCount,
        lastError: result.error,
      });
    }
    if (result.kind === "unanswered") {
      reportServerUnreachable();
      break;
    }
  }

  unfinishedDrains = unfinished ? unfinishedDrains + 1 : 0;
  nextDrainAt = unfinished ? Date.now() + Math.min(RETRY_DELAY_MS * 2 ** (unfinishedDrains - 1), SLOWEST_RETRY_MS) : 0;

  await updateLastSyncTime();
  if (syncedCount > 0) {
    queryClient.invalidateQueries({ queryKey: queryKeys.shoppingItems(familyId) });
    for (const listener of drainListeners) listener(familyId, syncedCount);
  }
}

async function drainQueue(context: DrainContext): Promise<void> {
  const { familyId } = context;
  if (drainingFamilies.has(familyId)) return;
  drainingFamilies.add(familyId);
  publish({ draining: true });
  try {
    await withDrainLock(familyId, () => drain(context));
  } catch (error) {
    console.error("Failed to send the offline queue:", error);
  } finally {
    drainingFamilies.delete(familyId);
    publish({ draining: false });
    await refreshQueue(familyId);
  }
}

/**
 * The offline queue: what is in it, and sending it.
 */
export function useOfflineQueue() {
  const { family, device } = useFamilyStore();
  const familyId = family?.id;
  const deviceId = device?.id;
  const queryClient = useQueryClient();
  const current = useSyncExternalStore(subscribeView, () => view, () => EMPTY);
  const operations = current.familyId === familyId ? current.operations : EMPTY.operations;
  const queueStats = useMemo(() => queueStatsOf(operations), [operations]);

  const processQueue = useCallback(
    async ({ retryFailed = false }: { retryFailed?: boolean } = {}) => {
      if (familyId) await drainQueue({ familyId, deviceId, queryClient, retryFailed });
    },
    [familyId, deviceId, queryClient],
  );

  // Give up on the changes the server keeps refusing.
  const clearFailedOperations = useCallback(async () => {
    if (!familyId) return;
    await dropChanges(familyId, operationsOf(familyId).filter((op) => op.status === "failed").map((op) => op.id));
  }, [familyId]);

  return { operations, queueStats, isSyncing: current.draining, processQueue, clearFailedOperations };
}

/**
 * Sends the queue by itself: as the app opens with changes left from last
 * time, when the server can be reached again, when the app comes back to the
 * front, and again after a while when something was left behind. Mounted once,
 * for the whole app (providers.tsx), so it does not take the shopping list
 * being open.
 */
export function useOfflineQueueAutoSync(): void {
  const { family } = useFamilyStore();
  const familyId = family?.id;
  const { isConnected } = useServerConnection();
  const { operations, processQueue } = useOfflineQueue();
  const [returns, setReturns] = useState(0);
  // When there is something to send: at once, or, with nothing but changes
  // marked as being sent, once those would have to have ended (a page closed
  // in the middle leaves them behind).
  const sending = operations.filter((op) => op.status === "syncing").map((op) => op.syncStartedAt ?? 0);
  const dueAt =
    drainableOperations(operations, { retryFailed: false }).length > 0
      ? 0
      : sending.length > 0
        ? Math.min(...sending) + STALE_SYNCING_MS + 1_000
        : null;

  useEffect(() => {
    if (!familyId) return;
    void refreshQueue(familyId);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      nextDrainAt = 0;
      void refreshQueue(familyId);
      setReturns((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [familyId]);

  useEffect(() => {
    if (!isConnected || dueAt === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const schedule = (earliest: number) => {
      const wait = Math.max(earliest, nextDrainAt) - Date.now();
      timer = setTimeout(run, Math.max(0, wait));
    };
    const run = async () => {
      if (Date.now() < nextDrainAt) return schedule(0);
      await processQueue();
      if (!stopped) schedule(Date.now() + RETRY_DELAY_MS);
    };
    schedule(dueAt);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [isConnected, dueAt, processQueue, returns]);
}

/**
 * Simple hook to get queue status for UI display
 */
export function useOfflineQueueStatus() {
  const { isOnline, isReachable, isConnected } = useServerConnection();
  const { queueStats } = useOfflineQueue();
  return { isOnline, isReachable, isConnected, ...queueStats };
}
