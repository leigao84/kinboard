import type { Timer } from "@/types/database";
import { msPastEnd, timerState } from "@/lib/timer-math";

/** How often a wall display repeats the tone while a timer rings. */
export const RING_EVERY_MS = 3_000;

/**
 * How long after a timer runs out the tone keeps repeating, unless somebody
 * dismisses it first. After that only the sound stops: "Time's up" stays, on
 * every page for BANNER_FOR_MS and on the widget until it is dismissed, so a
 * timer nobody is home for doesn't beep for an hour, and a panel that reloads
 * finds an old alarm waiting for it in silence.
 */
export const RING_FOR_MS = 2 * 60_000;

/** Whether a wall display should be ringing: some timer ran out less than RING_FOR_MS ago and is not dismissed. */
export function alarmRinging(timers: readonly Timer[], now: Date): boolean {
  return timers.some((timer) => timerState(timer, now) === "finished" && msPastEnd(timer, now) < RING_FOR_MS);
}

/**
 * How long a timer that ran out stays at the top of every page
 * (timer-banner.tsx). One nobody has answered in an hour is no longer about
 * the oven, and would sit on the wall screen for weeks; it stays on Home. The
 * same hour after which it stops counting for an assistant (lib/timers.ts).
 */
export const BANNER_FOR_MS = 60 * 60_000;

/** The timers every page names: ran out less than BANNER_FOR_MS ago, not dismissed. */
export function bannerTimers(timers: readonly Timer[], now: Date): Timer[] {
  return timers.filter((timer) => timerState(timer, now) === "finished" && msPastEnd(timer, now) < BANNER_FOR_MS);
}
