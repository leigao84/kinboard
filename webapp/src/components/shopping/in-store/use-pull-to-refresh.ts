"use client";

import { useRef, useState, type TouchEvent } from "react";

const THRESHOLD = 80;
const RESISTANCE = 0.4;

/** Pulling the list down from its very top refreshes it. */
export function usePullToRefresh(refresh: () => Promise<void>) {
  const [distance, setDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const startY = useRef<number | null>(null);

  const onTouchStart = (e: TouchEvent) => {
    startY.current = !refreshing && window.scrollY <= 0 ? e.touches[0].clientY : null;
  };
  const onTouchMove = (e: TouchEvent) => {
    if (startY.current === null) return;
    const pulled = window.scrollY > 0 ? 0 : (e.touches[0].clientY - startY.current) * RESISTANCE;
    setDistance(Math.max(0, Math.min(pulled, THRESHOLD * 1.5)));
  };
  const onTouchEnd = async () => {
    if (startY.current === null) return;
    startY.current = null;
    if (distance < THRESHOLD) return setDistance(0);
    setRefreshing(true);
    setDistance(THRESHOLD);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
      setDistance(0);
    }
  };

  return {
    distance,
    refreshing,
    /** 0 to 1: how much of the way has been pulled. */
    progress: Math.min(distance / THRESHOLD, 1),
    handlers: { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel: onTouchEnd },
  };
}
