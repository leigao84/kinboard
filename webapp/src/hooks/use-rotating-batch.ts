import { useCallback, useEffect, useRef, useState } from "react";

/** How soon a card with nothing to show asks again. */
export const RETRY_MS = 60_000;
/** A server that takes the request and never answers counts as a failure after this long. */
const FETCH_TIMEOUT_MS = 15_000;

/**
 * The screensaver's rotating cards (trivia, quotes): one item at a time, each
 * up for `itemMs`, and a new batch once the last has had its turn. Null until
 * there is one.
 *
 * A batch that cannot be fetched (the server restarting, the Wi-Fi gone)
 * never stops the rotation: the batch on screen starts over, and its end asks
 * again. With nothing on screen yet it asks again every RETRY_MS.
 *
 * `load` and `onItemEnd` must keep their identity between renders. `load`
 * answers an empty list, or throws, when there is nothing to be had;
 * `onItemEnd` is told each time an item's turn is over.
 */
export function useRotatingBatch<T extends object>(
  load: (signal: AbortSignal) => Promise<T[]>,
  itemMs: number,
  onItemEnd?: () => void,
): T | null {
  const [batch, setBatch] = useState<T[]>([]);
  const [index, setIndex] = useState(0);
  const fetching = useRef(false);

  const refill = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    let next: T[] = [];
    try {
      next = await load(AbortSignal.timeout(FETCH_TIMEOUT_MS));
    } catch {
      // No new batch this time.
    } finally {
      fetching.current = false;
    }
    // Copied when it starts over: a new object is a new turn, also for a batch of one.
    setBatch((prev) => (next.length > 0 ? next : prev.map((item) => ({ ...item }))));
    setIndex(0);
  }, [load]);

  const empty = batch.length === 0;
  useEffect(() => {
    if (!empty) return;
    void refill();
    const timer = setInterval(() => void refill(), RETRY_MS);
    return () => clearInterval(timer);
  }, [empty, refill]);

  const current = batch[index] ?? null;
  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => {
      onItemEnd?.();
      if (index + 1 < batch.length) setIndex(index + 1);
      else void refill();
    }, itemMs);
    return () => clearTimeout(timer);
  }, [current, index, batch.length, itemMs, onItemEnd, refill]);

  return current;
}
