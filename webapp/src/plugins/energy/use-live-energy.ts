"use client";

import { useMemo } from "react";
import { useEnergyConfig, useEnergyPeriodStats, useHomeAssistantEntityStates, useHomeAssistantStatus } from "@/hooks/use-home-assistant";
import { usePollState } from "@/hooks/use-ha-states";
import { useIsPluginEnabled } from "@/hooks/use-enabled-plugins";
import type { EnergyConfig } from "@/types/home-assistant";
import { isEnergyConfigured, livePowerEntityIds } from "./live-power";
import { includesWallbox, liveEnergy, withWallbox, type LiveEnergy } from "./model";
import { useEvChargingW } from "./use-ev-charging";

const NO_CONFIG: EnergyConfig = {};

/**
 * What the house does right now, as the energy page reads it: every live
 * sensor of `config`, from the family's one Home Assistant poll (no poll of
 * its own), through the energy model. The page, the Home menu's line and the
 * Home boxes all read it here, so they cannot disagree.
 */
export function useLiveEnergy(config: EnergyConfig | null | undefined, enabled: boolean, options: { cars?: boolean } = {}) {
  const cfg = config ?? NO_CONFIG;
  const ids = useMemo(() => livePowerEntityIds(cfg), [cfg]);
  const query = useHomeAssistantEntityStates(ids, enabled);
  const data = query.data;
  // What the cars charge with (undefined: none does): the house follows the "includes the wallbox" setting.
  // Only the energy page draws the car; the others read the cars only when the setting needs them.
  const evW = useEvChargingW(enabled && (options.cars === true || (!includesWallbox(cfg) && !!cfg.home_consumption)));
  const live: LiveEnergy = useMemo(
    () => withWallbox(liveEnergy(cfg, new Map((data ?? []).map((e) => [e.entity_id, e]))), evW, cfg),
    [cfg, data, evW],
  );
  // `answered`: the poll has answered at least once, so a missing reading is missing, not on its way.
  const { failed, tokenRejected, isLoading } = usePollState(query);
  return {
    live,
    evW,
    answered: data !== undefined,
    isLoading,
    // The last attempt failed: the readings are missing, or old.
    failed: enabled && failed,
    tokenRejected,
    isFetching: query.isFetching,
    refetch: query.refetch,
  };
}

/**
 * Is there energy for Home to show: the energy plugin on and a sensor set up
 * (`isEnergyConfigured`, the question the navigation and the page ask). The
 * Home menu shows its energy line, and renders at all for a family with
 * nothing else in it, on this.
 */
export function useEnergyConfigured(): boolean {
  const enabled = useIsPluginEnabled("energy");
  const config = useEnergyConfig();
  return enabled && isEnergyConfigured(config);
}

export type EnergyAtHomeState = "loading" | "disabled" | "disconnected" | "unconfigured" | "ready";

/**
 * Energy as Home's box and the dashboard's card show it: why there is nothing
 * yet (the plugin off, Home Assistant not connected, no sensor set up), or
 * the live line, today's solar and the battery's charge.
 *
 * `solarTodayKWh` and `socPct`: undefined when that sensor is not configured
 * (the figure is not shown), null when it is but has no reading ("—"), never
 * a 0 standing in for an unknown.
 */
export function useEnergyAtHome(): {
  state: EnergyAtHomeState;
  live: LiveEnergy;
  solarTodayKWh: number | null | undefined;
  socPct: number | null | undefined;
} {
  const enabled = useIsPluginEnabled("energy");
  const { data: settings, isPending } = useHomeAssistantStatus();
  const config = settings?.energy_config;
  const connected = !!settings?.url && !!settings?.access_token;
  const configured = isEnergyConfigured(config);
  const on = enabled && connected && configured;
  const { live, isLoading: liveLoading } = useLiveEnergy(config, on);
  // Today's solar on the live path the energy page's "today" reads.
  const today = useEnergyPeriodStats(on ? (config ?? undefined) : undefined, "day");

  const state: EnergyAtHomeState = !enabled
    ? "disabled"
    : isPending || (on && liveLoading)
      ? "loading"
      : !connected
        ? "disconnected"
        : !configured
          ? "unconfigured"
          : "ready";
  return {
    state,
    live,
    solarTodayKWh: config?.solar_energy_today ? (today.totals.solarKWh ?? null) : undefined,
    socPct: config?.battery_soc ? live.socPct : undefined,
  };
}
