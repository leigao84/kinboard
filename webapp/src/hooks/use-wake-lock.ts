"use client";

import { useEffect, useState } from "react";

/**
 * Keep the screen on while `active`. The browser drops a wake lock whenever
 * the page is hidden (another tab, the screen turned off by hand), so it is
 * asked for again when the page comes back. Where there is no Wake Lock API
 * (older Safari, an http:// address) this does nothing.
 *
 * Returns whether the screen is being kept on right now.
 */
export function useWakeLock(active: boolean): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!active || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;

    const request = async () => {
      try {
        const lock = await navigator.wakeLock.request("screen");
        if (cancelled) return void lock.release().catch(() => {});
        sentinel = lock;
        setHeld(true);
        lock.addEventListener("release", () => {
          if (sentinel === lock) setHeld(false);
        });
      } catch {
        // Refused (battery saver, not visible): the screen may sleep, nothing else breaks.
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && (!sentinel || sentinel.released)) void request();
    };

    void request();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      void sentinel?.release().catch(() => {});
    };
  }, [active]);
  return held;
}
