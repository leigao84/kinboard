"use client";

import { useMinuteClock } from "@/hooks/use-minute-clock";
import { useFamilyTimeZone } from "@/hooks/use-family-time";
import { useSetting, useTodos } from "@/hooks/use-queries";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { creatureMood, readBedtime, type Bedtime, type CreatureMood } from "@/lib/creature-mood";
import { MINUTE_MS } from "@/lib/minute-clock";

// The family's zone with the server's fallback: one rule for the whole board
// since #700, defined beside the board's clock.
export { useFamilyTimeZone };

export { useMinuteClock };

/**
 * The family's creature bedtime (Settings -> Creatures), followed live
 * so a change made on another screen reaches a wall display.
 */
export function useCreatureBedtime(): Bedtime {
  const { data } = useSetting<unknown>(SETTINGS_KEYS.creatureBedtime, null, { backstop: true });
  return readBedtime(data);
}

/**
 * A child's creature's mood right now (lib/creature-mood.ts): from the
 * family's tasks -- the same todos query every task screen shares, so a tick
 * anywhere turns the creature happy as soon as the list updates -- and the
 * family's clock, re-read each minute.
 */
export function useCreatureMood(personId: string | null | undefined): CreatureMood {
  const minute = useMinuteClock();
  const timeZone = useFamilyTimeZone();
  const bedtime = useCreatureBedtime();
  const { data: tasks } = useTodos({ enabled: Boolean(personId) });
  if (!personId || minute === 0) return "normal";
  return creatureMood({ personId, tasks: tasks ?? [], now: new Date(minute * MINUTE_MS), timeZone, bedtime });
}
