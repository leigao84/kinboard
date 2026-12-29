"use client";

import { useState, useEffect, useCallback } from "react";
import { useFamilyStore } from "@/stores/family-store";
import { useRealtimeStatusStore } from "@/stores/realtime-status-store";
import { useLiveBackstop } from "./use-live-backstop";
import type { PresenceState } from "@/types/screensaver";

/** Without live updates, polling is the only way to notice somebody walking up. */
const POLL_MS = 3_000;
/** With them the server says so at once; this notices a sensor that went quiet, or a change that got lost. */
const POLL_LIVE_MS = 15_000;

/** No presence sensor on this device (or not yet known). */
const NO_SENSOR: PresenceState = { detected: false, lastSeen: null, stale: true, isEnabled: false };

/**
 * Hook to get presence sensor state for the current device
 * Only polls when the device has presence sensor enabled
 */
export function usePresence(): PresenceState {
  const { device } = useFamilyStore();
  const pollInterval = useLiveBackstop(POLL_MS, POLL_LIVE_MS);
  const presenceChanges = useRealtimeStatusStore((s) => s.presenceChanges);
  const [presence, setPresence] = useState<PresenceState>(NO_SENSOR);

  const isEnabled = device?.has_presence_sensor ?? false;
  const deviceId = device?.id;

  const fetchPresence = useCallback(async () => {
    if (!deviceId || !isEnabled) return;

    try {
      const response = await fetch(`/api/presence?device_id=${deviceId}`);
      if (response.ok) {
        const data = await response.json();
        setPresence({
          detected: data.detected,
          lastSeen: data.lastSeen,
          distance: data.distance,
          stale: data.stale,
          isEnabled: true,
        });
      }
    } catch (err) {
      console.warn("[Presence] Failed to fetch state:", err);
      // On error, mark as stale but keep last known state
      setPresence((prev) => ({ ...prev, stale: true }));
    }
  }, [deviceId, isEnabled]);

  // A sensor switched off reads as none, from the render that says so.
  if (!isEnabled && presence !== NO_SENSOR) setPresence(NO_SENSOR);

  useEffect(() => {
    if (!isEnabled) return;

    // Fetch immediately
    // eslint-disable-next-line react-hooks/set-state-in-effect -- polls the sensor's reading from the server; the state is set as each answer arrives
    fetchPresence();

    // Then poll at interval
    const interval = setInterval(fetchPresence, pollInterval);

    return () => clearInterval(interval);
    // `presenceChanges`: somebody came or went, so ask now.
  }, [isEnabled, pollInterval, fetchPresence, presenceChanges]);

  return presence;
}
