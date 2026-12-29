import type { QueryClient } from "@tanstack/react-query";
import { parseLive } from "@/lib/ha/live-states";
import type { MediaLivePush } from "@/plugins/media/types";
import { useRealtimeStatusStore } from "@/stores/realtime-status-store";

/**
 * Music Assistant's part of the family's stream (hooks/use-realtime.ts): the
 * players as they are after a change take the place of the last reading
 * (hooks/use-media-player-state.ts).
 */
export function listenToMedia(
  es: EventSource,
  queryClient: QueryClient,
  familyId: string,
  heard: () => void,
  gone: () => boolean,
) {
  const on = <T extends object>(name: string, act: (message: T) => void) =>
    es.addEventListener(name, (event) => {
      const message = gone() ? null : parseLive<T>((event as MessageEvent<string>).data);
      if (!message) return;
      heard();
      act(message);
    });

  /** Asks again even while a first reading is under way, which TanStack Query would only join. */
  const queueChanged = (...id: string[]) => {
    const queryKey = ["media-queue", ...id];
    void queryClient.cancelQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey });
  };

  on<{ up: boolean }>("media_live", ({ up }) => {
    useRealtimeStatusStore.setState({ mediaLive: up });
    queueChanged();
  });
  on<MediaLivePush>("media", ({ players, queues }) => {
    const queryKey = ["media-states", familyId];
    // A reading on its way is older than this.
    void queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData(queryKey, Object.fromEntries(players.map((p) => [p.id, p])));
    for (const id of queues) queueChanged(id);
  });
}
