import type { MediaPlayerState } from "@/plugins/media/types";

/**
 * Where the playhead is now, extrapolated from the last reading.
 *
 * Only `playing` advances — a paused player's position is whatever it was when
 * it paused, and advancing it would make a stopped track appear to run.
 */
export function interpolatedPosition(
  state: MediaPlayerState,
  now: Date,
): number | undefined {
  if (state.position === undefined) return undefined;
  if (state.status !== "playing" || !state.positionUpdatedAt) return state.position;

  const since = (now.getTime() - new Date(state.positionUpdatedAt).getTime()) / 1000;
  // A clock that has gone backwards must not produce a negative position.
  const elapsed = Number.isFinite(since) && since > 0 ? since : 0;

  const advanced = state.position + elapsed;
  return state.duration !== undefined ? Math.min(advanced, state.duration) : advanced;
}

/** A slider's knob on a player, as easy to see on a dark card as on a light one. */
export const KNOB =
  "[&_[role=slider]]:size-[1.125rem] [&_[role=slider]]:border-2 [&_[role=slider]]:border-primary [&_[role=slider]]:bg-card";

/** Seconds as a player shows them: 4:05. */
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
