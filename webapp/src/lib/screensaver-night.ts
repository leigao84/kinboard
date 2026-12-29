import { isSleepyTime, type Bedtime } from "@/lib/creature-mood";

/**
 * The idle screen's night (RFC-021 §3.4): while the family's bedtime runs
 * (Settings -> Creatures, 20:00 to 06:30 unless changed), if the family
 * switched night on under Settings -> Screensaver, the screensaver shows a
 * dim clock and nothing else. One clock for the household: the screen's
 * night is the children's (§8.4).
 */
export function isScreensaverNight(on: boolean | undefined, now: Date, timeZone: string | null | undefined, bedtime: Bedtime): boolean {
  return on === true && isSleepyTime(now, timeZone, bedtime);
}

/** How long the night clock stays in one place. */
export const NIGHT_CLOCK_MS = 4 * 60 * 1000;

/**
 * Where the night clock stands in its `step`th place: shares (0 to 1) of the
 * room left beside and above it. The R2 sequence: each next place is far from
 * the last, and over a night they cover the screen evenly and never repeat.
 */
export function nightClockSpot(step: number): { x: number; y: number } {
  return { x: (0.5 + step * 0.7548776662) % 1, y: (0.5 + step * 0.569840291) % 1 };
}
