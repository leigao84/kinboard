import { OPTIMISTIC_SETTLE_MS } from "../../src/lib/home-assistant-optimism";

/**
 * Catches the settle timer of `useEntityAction` (how long a tile waits for
 * Home Assistant to report a command done), so a spec runs it out by hand
 * instead of waiting for it. Every other timer runs as usual.
 * Call `restore()` when done.
 */
export function catchSettles() {
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const waiting = new Map<unknown, () => void>();
  globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
    if (ms !== OPTIMISTIC_SETTLE_MS) return realSet(fn, ms, ...rest);
    const handle = {};
    waiting.set(handle, fn);
    return handle;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((handle?: Parameters<typeof clearTimeout>[0]) => {
    if (!waiting.delete(handle)) realClear(handle);
  }) as typeof clearTimeout;
  return {
    /** How many are waiting. */
    count: () => waiting.size,
    /** The time is up for all of them; call it inside act(). */
    runOut() {
      const due = [...waiting.values()];
      waiting.clear();
      due.forEach((fn) => fn());
    },
    restore() {
      globalThis.setTimeout = realSet;
      globalThis.clearTimeout = realClear;
    },
  };
}
