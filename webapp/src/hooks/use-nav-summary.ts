"use client";

import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { keepKnown, navSummaryKey, type NavSummary } from "@/lib/nav-summary";
import { feedIsCurrent } from "@/lib/realtime/feed-state";
import { useFamilyStore } from "@/stores/family-store";
import { useLiveBackstop } from "./use-live-backstop";

/** The first wait after a request that failed while nothing is known yet; it doubles from there, up to a minute. */
const RETRY_MS = 5_000;
const RETRY_MAX_MS = 60_000;

/** What the navigation shows of the family's data (lib/nav-summary.ts), kept fresh by the change feed (hooks/use-realtime.ts). */
export function useNavSummary() {
  const familyId = useFamilyStore((s) => s.family?.id);
  const queryClient = useQueryClient();
  const backstop = useLiveBackstop(60_000, 5 * 60_000);
  return useQuery({
    queryKey: navSummaryKey(familyId),
    enabled: Boolean(familyId),
    // Without a first answer most entries are missing (a server that was just
    // restarting), so that is not left until the next backstop.
    refetchInterval: ({ state }) =>
      state.data === undefined && state.errorUpdateCount > 0 ? Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** (state.errorUpdateCount - 1)) : backstop,
    queryFn: async (): Promise<NavSummary> => {
      const r = await fetch("/api/nav-summary");
      if (!r.ok) throw new Error(`nav-summary: ${r.status}`);
      return keepKnown((await r.json()) as NavSummary, queryClient.getQueryData<NavSummary>(navSummaryKey(familyId)));
    },
  });
}

/**
 * Something saved on this screen while no change arrives by itself: the
 * numbers in the navigation are read again. With the feed running it
 * announces this screen's own changes too. Mounted once (app/providers.tsx).
 */
export function useNavSummaryAfterSaves() {
  const queryClient = useQueryClient();
  const familyId = useFamilyStore((s) => s.family?.id);
  useEffect(() => {
    if (!familyId) return;
    return queryClient.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success" || feedIsCurrent()) return;
      void queryClient.invalidateQueries({ queryKey: navSummaryKey(familyId) });
    });
  }, [queryClient, familyId]);
}

type Counted = "tickers" | "vehicles" | "mediaPlayers" | "pocketMoneyAccounts";

/** For a plugin's `useOwnDataCount`. */
function useCount(what: Counted): { count: number | undefined; loading: boolean } {
  const { data, isPending } = useNavSummary();
  return { count: data?.[what] ?? undefined, loading: isPending };
}

export const useTickersCount = () => useCount("tickers");
export const useVehiclesCount = () => useCount("vehicles");
export const useMediaPlayersCount = () => useCount("mediaPlayers");
export const usePocketMoneyAccountsCount = () => useCount("pocketMoneyAccounts");
