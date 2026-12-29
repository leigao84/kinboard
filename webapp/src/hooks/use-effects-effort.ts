"use client";

import { useSyncExternalStore } from "react";
import { effectsState, subscribeEffects, type EffectsState } from "@/lib/effects-effort";

const FULL: EffectsState = { level: 0, full: false };

/** How far the moving scenes have stepped down on this device (lib/effects-effort.ts). */
export function useEffectsEffort(): EffectsState {
  return useSyncExternalStore(subscribeEffects, effectsState, () => FULL);
}
