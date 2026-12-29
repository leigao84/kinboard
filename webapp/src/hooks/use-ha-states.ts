import { useMemo } from "react";
import { useQuery, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useFamilyStore } from "@/stores/family-store";
import type { HAEntity } from "@/types/home-assistant";
import {
  HA_STATES_POLL_MS,
  HaTokenRejectedError,
  isHaConnected,
  isHaTokenRejected,
  statesFailure,
} from "@/lib/ha-connection";
import { withChanges, type HaSnapshot } from "@/lib/ha/live-states";
import { useRealtimeStatusStore } from "@/stores/realtime-status-store";
import { useHomeAssistantStatus } from "./use-home-assistant";

/**
 * One Home Assistant poll per family, shared by every screen and card.
 *
 * Every reader of entity states (the room screen, the Home screen's device
 * menu, the vehicle cards, the energy page, the screensaver, the media player)
 * used to run its own query, keyed on its own list of ids and on its own
 * clock, each one a request that made the server ask Home Assistant again.
 * Now there is one query per family against
 * `/api/homeassistant/family-states`, which answers only the entities the
 * family's screens use; the readers are selectors over it.
 *
 * TanStack Query runs a refetch timer per observer, but resets every
 * observer's timer whenever the query changes (a fetch starting or landing),
 * so however many screens read it, it is asked once per tick, and the tick is
 * the fastest interval among the observers on screen: the media player's
 * device on screen asks every 3 s while it is shown, everything else reads
 * along at HA_STATES_POLL_MS (lib/ha-connection.ts).
 *
 * That is while the server has to ask Home Assistant itself. While it listens
 * to it instead (lib/ha/live), the changes arrive over the family's stream
 * (hooks/use-realtime.ts) and the poll is a slow check behind them.
 */
export { HA_STATES_POLL_MS };

/**
 * The rate while the server hears Home Assistant itself and passes every
 * change on (lib/ha/live-states.ts): a slow check behind that, answered from
 * the server's memory. A faster reader keeps this one too.
 */
export const HA_STATES_LIVE_POLL_MS = 60_000;

export interface HaStates extends HaSnapshot {
  /** Home Assistant refused the saved token; reconnecting is the fix. */
  tokenRejected: boolean;
}

const NO_ENTITIES: HAEntity[] = [];
const NOTHING: HaSnapshot = { byId: new Map(), fetchedAt: "" };

/**
 * Why each family's last poll failed. React Query clears a query's error when
 * it asks again with nothing read yet, so the reason is kept here until the
 * next answer. Not in a component: a page opened during that request has to
 * know it too.
 */
const lastFailure = new Map<string, unknown>();

async function fetchHaStates(familyId: string): Promise<HaSnapshot> {
  try {
    const snapshot = await requestHaStates(familyId);
    lastFailure.delete(familyId);
    return snapshot;
  } catch (error) {
    lastFailure.set(familyId, error);
    throw error;
  }
}

async function requestHaStates(familyId: string): Promise<HaSnapshot> {
  const params = new URLSearchParams({ family_id: familyId });
  const response = await fetch(`/api/homeassistant/family-states?${params}`);
  if (!response.ok) {
    const failure = statesFailure(response.status, await response.json().catch(() => null));
    // Our own 401: nothing saved (or no session). No readings, not an error.
    if (failure === "not_configured") return NOTHING;
    // Home Assistant answered and refused the saved token: not "no readings"
    // and not "unreachable" either — the fix is to reconnect in Settings.
    if (failure === "token_rejected") throw new HaTokenRejectedError();
    throw new Error("Failed to fetch entity states");
  }
  const body = (await response.json()) as { entities?: HAEntity[]; fetchedAt?: string; live?: HaSnapshot["live"] };
  const snapshot: HaSnapshot = {
    byId: new Map((body.entities ?? []).map((e) => [e.entity_id, e])),
    fetchedAt: body.fetchedAt ?? "",
    ...(body.live ? { live: body.live } : {}),
  };
  // What changed while the answer was on its way.
  return withChanges(snapshot) ?? snapshot;
}

/**
 * The shared query, seen through `select`. Every observer passes the same
 * options but its own `select`, so all of them read one cache entry and one
 * request serves them all.
 */
function useHaStatesQuery<T>(
  select: (snapshot: HaSnapshot) => T,
  enabled = true,
  intervalMs: number = HA_STATES_POLL_MS,
): UseQueryResult<T> {
  const { family } = useFamilyStore();
  const familyId = family?.id;
  const { data: settings } = useHomeAssistantStatus();
  const connected = isHaConnected(settings);
  const live = useRealtimeStatusStore((s) => s.haLive && s.status === "connected");

  return useQuery({
    queryKey: ["ha-states", familyId],
    queryFn: () => fetchHaStates(familyId!),
    select,
    enabled: !!familyId && connected && enabled,
    retry: false,
    staleTime: live ? HA_STATES_LIVE_POLL_MS : HA_STATES_POLL_MS,
    // A refused token stops the polling: asking again with the same token
    // gets the same answer, and Home Assistant counts every refusal towards
    // banning the address that keeps sending it. A retry, reconnecting
    // (which invalidates this query) or the window regaining focus starts it
    // again.
    //
    // While changes come by themselves every reader is content with the slow
    // check. Otherwise `intervalMs` is this observer's own rate; the shared query is asked at
    // the fastest rate among its mounted observers, still once per tick.
    refetchInterval: (query) => (isHaTokenRejected(query.state.error) ? false : live ? Math.max(intervalMs, HA_STATES_LIVE_POLL_MS) : intervalMs),
    refetchIntervalInBackground: false,
  });
}

/**
 * Asks the family's poll again now, for a write that changes which entities
 * the family uses (a catalogue device, a car, a media player, the Home
 * Assistant setting's energy, Tesla and dashboard lists). The query is keyed
 * on the family only, so a screen that starts asking for a new id would
 * otherwise read the old answer, without it, until the next tick: a device
 * just added would read "Not reachable" for up to a poll.
 */
export function invalidateHaStates(qc: QueryClient, familyId: string | undefined): Promise<void> {
  return qc.invalidateQueries({ queryKey: ["ha-states", familyId] });
}

const whole = (snapshot: HaSnapshot) => snapshot;

/**
 * The family's entity states, by id, and whether Home Assistant refused the
 * token. `enabled: false` asks nothing (what is already cached is still read).
 */
export function useHaStates(enabled = true): UseQueryResult<HaStates> {
  const query = useHaStatesQuery(whole, enabled);
  const tokenRejected = isHaTokenRejected(query.error);
  const data = useMemo(
    () => (query.data || tokenRejected ? { ...(query.data ?? NOTHING), tokenRejected } : undefined),
    [query.data, tokenRejected],
  );
  return { ...query, data } as UseQueryResult<HaStates>;
}

/**
 * The entities named by `ids`, in that order; an id the family's answer does
 * not hold is left out. `enabled: false` asks nothing (what is already cached
 * is still read). `intervalMs` asks for a faster poll while this reader is
 * mounted (see HA_STATES_POLL_MS).
 */
export function useEntitiesQuery(
  ids: readonly string[],
  enabled = true,
  intervalMs: number = HA_STATES_POLL_MS,
): UseQueryResult<HAEntity[]> {
  // Keyed on the ids' content, not the array: callers build a new array on
  // every render, and a new `select` would run again each time.
  const key = ids.join("\n");
  const select = useMemo(() => {
    const wanted = key ? key.split("\n") : [];
    return (snapshot: HaSnapshot): HAEntity[] => {
      const out: HAEntity[] = [];
      for (const id of wanted) {
        const entity = snapshot.byId.get(id);
        if (entity) out.push(entity);
      }
      return out;
    };
  }, [key]);
  return useHaStatesQuery(select, enabled, intervalMs);
}

/**
 * Whether the poll's last attempt failed and why, whether that was a refused
 * token, and whether its first answer is still to come. Not the query's own
 * `isError`, `error` and `isLoading`: with nothing read yet, React Query goes
 * back to "loading" for each new attempt, so a page would swap its notice for
 * a skeleton, or for another reason, and back every time it asks.
 */
export function usePollState(query: Pick<UseQueryResult, "isError" | "error" | "isLoading" | "errorUpdateCount">): {
  failed: boolean;
  /** The last attempt's error, also while the next one runs. */
  error: unknown;
  tokenRejected: boolean;
  isLoading: boolean;
} {
  const familyId = useFamilyStore((s) => s.family?.id);
  const tryingAgain = query.isLoading && query.errorUpdateCount > 0;
  const error = tryingAgain ? (familyId ? lastFailure.get(familyId) : undefined) : query.error;
  return {
    failed: query.isError || tryingAgain,
    error,
    tokenRejected: isHaTokenRejected(error),
    isLoading: query.isLoading && !tryingAgain,
  };
}

export function useEntities(ids: readonly string[]): {
  entities: HAEntity[];
  isLoading: boolean;
  isError: boolean;
  isFetching: boolean;
  tokenRejected: boolean;
  refetch: () => void;
} {
  const query = useEntitiesQuery(ids);
  const { refetch } = query;
  const { failed, tokenRejected, isLoading } = usePollState(query);
  return {
    entities: query.data ?? NO_ENTITIES,
    isLoading,
    isError: failed,
    isFetching: query.isFetching,
    tokenRejected,
    refetch: useMemo(() => () => void refetch(), [refetch]),
  };
}

export function useEntity(id: string): { entity: HAEntity | undefined; isLoading: boolean; tokenRejected: boolean } {
  const select = useMemo(() => (snapshot: HaSnapshot) => snapshot.byId.get(id), [id]);
  const query = useHaStatesQuery(select);
  return {
    entity: query.data,
    isLoading: query.isLoading,
    tokenRejected: isHaTokenRejected(query.error),
  };
}
