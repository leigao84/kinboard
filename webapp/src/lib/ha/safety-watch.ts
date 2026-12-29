/**
 * Whether anybody is still watching the smoke, leak, gas and CO detectors, or
 * the burglar alarm.
 *
 * The safety banner draws what is going off. With Home Assistant away or its
 * token refused there is nothing to draw, and a silent screen reads as "all
 * detectors quiet". So the time of the last good reading that held a detector
 * is kept, in this browser too: a wall screen that reloads during the outage
 * has no reading of its own to go by.
 *
 * A household without any has no record and is told nothing.
 */

/** No good reading for this long, and the screen says so. A Home Assistant restart is shorter. */
export const UNWATCHED_AFTER_MS = 180_000;
/** The stored time is good enough at this step; the poll is every ten seconds. */
const RECORD_STEP_MS = 60_000;

/**
 * How long until the screen may say so. Counted from the last reading, but
 * never from before the page was opened: a screen switched on in the morning
 * gets the same few minutes to reach Home Assistant.
 */
export function unwatchedDelay(lastReading: number, openedAt: number, now: number): number {
  return Math.max(0, Math.max(lastReading, openedAt) + UNWATCHED_AFTER_MS - now);
}

/** Kept apart: a household can have detectors, a burglar alarm, or both. */
export type Watched = "detectors" | "burglar";
const keyFor = (familyId: string, what: Watched) =>
  `tiedenwerk-${what === "burglar" ? "burglar" : "safety"}-reading:${familyId}`;

/** When this browser last had a reading of the family's detectors, or null. */
export function readSafetyReading(familyId: string, what: Watched = "detectors"): number | null {
  if (typeof window === "undefined") return null;
  try {
    const at = Number(window.localStorage.getItem(keyFor(familyId, what)));
    return Number.isFinite(at) && at > 0 ? at : null;
  } catch {
    return null;
  }
}

/** A good reading at `at`; with none of them in it, the record goes. */
export function recordSafetyReading(familyId: string, at: number, hasOne: boolean, what: Watched = "detectors"): void {
  try {
    if (!hasOne) {
      window.localStorage.removeItem(keyFor(familyId, what));
      return;
    }
    const last = readSafetyReading(familyId, what);
    if (last !== null && Math.abs(at - last) < RECORD_STEP_MS) return;
    window.localStorage.setItem(keyFor(familyId, what), String(at));
  } catch {
    // Storage blocked: only a reload during an outage goes unnoticed.
  }
}
