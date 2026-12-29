"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useBringSettings, useBringSync, BringRequestError, type BringSyncResult } from "@/hooks/use-bring";
import { onQueueDrained } from "@/hooks/use-offline-queue";

/**
 * Where the family's Bring! connection stands, from the last real answer —
 * not from whether credentials happen to be saved. The badge used to say
 * "Bring! Sync ✓" with a dead token while every push failed into the console.
 */
export type BringState =
  | { kind: "off" }
  | { kind: "syncing" }
  | { kind: "ok"; at: Date }
  | { kind: "signin" }
  | { kind: "nolist" }
  | { kind: "unreachable" };

/** The state a sync's answer (or failure) leaves behind. Pure, for the tests. */
export function bringStateFrom(result: { data?: BringSyncResult; error?: unknown }, at: Date): BringState {
  if (result.error) {
    // Only Bring!'s own sign-in running out asks for a new sign-in. The route
    // also answers 401 when the device's Tiedenwerk session does not match the
    // family; sending the user to Settings → Bring! would not help with that.
    return result.error instanceof BringRequestError && result.error.status === 401 && result.error.reason === "Token expired"
      ? { kind: "signin" }
      : { kind: "unreachable" };
  }
  const data = result.data;
  if (!data) return { kind: "syncing" };
  if (data.status === "synced") return { kind: "ok", at };
  return data.reason === "no_list" ? { kind: "nolist" } : { kind: "signin" };
}

/** Changes within this long of each other reach Bring! in one sync. */
const SETTLE_MS = 1500;

/**
 * The shopping pages' one way to Bring!: the server sync (lib/bring-sync.ts),
 * run as the page opens and again shortly after every change made on it.
 *
 * It replaces the pages' own add/remove calls, which were a second path to
 * Bring! beside the sync: they sent no amount or note after the first add,
 * dropped every failure into the console, and an undo after a delete fought
 * them. The sync works out from the rows what Bring! has not heard yet — a
 * new item, a tick, a deletion, a changed amount — so a change that fails to
 * arrive is simply sent with the next one.
 *
 * `onFailure` is called once per page visit, for the first sync after a change
 * that fails — the badge shows the state from then on.
 *
 * Changes made offline reach the database only when the offline queue drains
 * after reconnecting — usually after the reconnect sync has already run — so
 * a sync is asked for again once a drain has sent something.
 */
export function useBringLink({ isOnline, onFailure }: { isOnline: boolean; onFailure?: (state: BringState) => void }) {
  const { data: settings } = useBringSettings();
  const connected = !!settings?.credentials && !!settings?.selectedListId;
  const sync = useBringSync();
  const syncMutate = sync.mutate;
  const syncAsync = sync.mutateAsync;
  const [state, setState] = useState<BringState>({ kind: "syncing" });
  const told = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failure = useRef(onFailure);
  useEffect(() => {
    failure.current = onFailure;
  }, [onFailure]);

  const run = useCallback(
    async (afterChange: boolean): Promise<BringState> => {
      setState((s) => (s.kind === "ok" ? s : { kind: "syncing" }));
      let next: BringState;
      try {
        next = bringStateFrom({ data: await syncAsync() }, new Date());
      } catch (error) {
        next = bringStateFrom({ error }, new Date());
      }
      setState(next);
      if (afterChange && next.kind !== "ok" && !told.current) {
        told.current = true;
        failure.current?.(next);
      }
      return next;
    },
    [syncAsync],
  );

  // As the page opens (and when the list or the connection changes): what was
  // added or bought in the Bring! app arrives now, not with the next
  // two-minute background run.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- asks the server for a Bring! sync as the page opens; the state follows its answer
    if (connected && isOnline) void run(false);
  }, [connected, isOnline, settings?.selectedListId, run]);

  /** Call after any change to the list; changes in quick succession share one sync. */
  const changed = useCallback(() => {
    if (!connected || !isOnline) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void run(true);
    }, SETTLE_MS);
  }, [connected, isOnline, run]);

  /** Sync at once and wait for it (pull to refresh): a pending change goes with it. Null when there was nothing to ask. */
  const syncNow = useCallback(async () => {
    if (!connected || !isOnline) return null;
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    return run(false);
  }, [connected, isOnline, run]);

  // The offline queue has just drained: what it sent has not reached Bring! yet.
  useEffect(() => onQueueDrained(() => changed()), [changed]);

  // Leaving the page with a change still waiting: send it now rather than
  // leave it for the background run (which "Auto sync" may have switched off).
  useEffect(() => () => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    syncMutate();
  }, [syncMutate]);

  // Offline no sync is asked for, so "syncing" would spin for ever; the
  // offline banner already says changes are kept here until the connection
  // is back. A result from before going offline still shows.
  const shown: BringState = !connected || (!isOnline && state.kind === "syncing") ? { kind: "off" } : state;
  return { connected, state: shown, changed, syncNow };
}
