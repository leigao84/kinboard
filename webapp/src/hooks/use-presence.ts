"use client";

import { useState, useEffect, useCallback } from "react";
import { useFamilyStore } from "@/stores/family-store";
import type { PresenceState } from "@/types/screensaver";

const DEFAULT_POLL_INTERVAL = 3000; // 3 seconds - balance between responsiveness and CPU usage

/** No presence sensor on this device (or not yet known). */
const NO_SENSOR: PresenceState = { detected: false, lastSeen: null, stale: true, isEnabled: false };

/**
 * Hook to get presence sensor state for the current device
 * Only polls when the device has presence sensor enabled
 */
export function usePresence(pollInterval = DEFAULT_POLL_INTERVAL): PresenceState {
  const { device } = useFamilyStore();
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
  }, [isEnabled, pollInterval, fetchPresence]);

  return presence;
}
