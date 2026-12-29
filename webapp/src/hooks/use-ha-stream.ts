"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { forgetDeltas, parseLive, rememberDelta, withChanges, type HaSnapshot } from "@/lib/ha/live-states";
import type { HaLiveDelta, HaLiveStatus } from "@/lib/ha/live/messages";
import type { InvalidationBatch } from "@/lib/realtime/invalidation-batch";
import { useRealtimeStatusStore } from "@/stores/realtime-status-store";

/**
 * Home Assistant's part of the family's stream (hooks/use-realtime.ts): what
 * changed in the house is laid over the family's one reading
 * (hooks/use-ha-states.ts), and read again whenever the two do not join up.
 *
 * Returns, in a ref, the function that listens on a new stream. `heard` is
 * called for every message, and nothing is done once `gone` says so.
 */
export function useHaStream(familyId: string | undefined, batch: InvalidationBatch) {
  const queryClient = useQueryClient();

  const listen = (es: EventSource, heard: () => void, gone: () => boolean) => {
    const queryKey = ["ha-states", familyId];
    const read = () => queryClient.getQueryData<HaSnapshot>(queryKey);

    // Whether changes come by themselves; a new start is read once more.
    es.addEventListener("ha_live", (event) => {
      const status = gone() ? null : parseLive<HaLiveStatus>((event as MessageEvent<string>).data);
      if (!status) return;
      heard();
      forgetDeltas();
      useRealtimeStatusStore.getState().setHaLive(status.up);
      const at = read()?.live;
      if (status.up && at?.link === status.link && at.seq === status.seq) return;
      batch.invalidateQueries({ queryKey });
    });

    es.addEventListener("ha", (event) => {
      const delta = gone() ? null : parseLive<HaLiveDelta>((event as MessageEvent<string>).data);
      if (!delta) return;
      heard();
      const { joined } = rememberDelta(delta);
      const now = read();
      if (!now) return;
      const next = joined ? withChanges(now) : null;
      if (!next) batch.invalidateQueries({ queryKey });
      else if (next !== now) queryClient.setQueryData(queryKey, next);
    });
  };

  const latest = useRef(listen);
  useEffect(() => {
    latest.current = listen;
  });
  return latest;
}
