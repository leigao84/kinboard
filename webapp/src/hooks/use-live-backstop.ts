"use client";

import { useRealtimeStatusStore } from "@/stores/realtime-status-store";

/**
 * How often to ask again for something the change feed already announces.
 *
 * While the stream is up (hooks/use-realtime.ts) a change arrives by itself,
 * and everything is read again after a gap, so the poll is only a slow
 * backstop: it never stops, because a wall screen that misses a doorbell is
 * worse than a request too many. While the stream is down, starting, or
 * paused by a lost database connection, nothing arrives by itself and the
 * poll is what the screen lives on: the short interval.
 */
export function useLiveBackstop(whileDown: number, whileLive: number): number {
  const live = useRealtimeStatusStore((s) => s.status === "connected");
  return live ? whileLive : whileDown;
}
