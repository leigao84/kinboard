/**
 * The energy page's live figures: what the sun, the battery, the grid and the
 * house are doing right now, read from the sensors the family configured.
 *
 *   - Every configured sensor is fetched, the combined grid sensor
 *     (`grid_power`, positive for import and negative for export) too: the
 *     import and export figures fall back to it, and without it such a house
 *     reads 0 W from the grid.
 *   - A configured house-consumption sensor is the house figure; the balance
 *     of the others stands in only when there is none.
 *   - A sensor without a reading is `null` and the page shows a dash. As 0, an
 *     offline inverter would read as a dark sky.
 *   - A power reported in kW is read as kW.
 */

import type { HaEntityLike } from "@/lib/ha/reading";
import { readPowerW as readPowerWModel, configuredNodes, liveEnergy } from "./model";
import type { EnergyConfig } from "@/types/home-assistant";

/** A power reading in watts, whatever unit the sensor reports it in; null without a reading. */
export const readPowerW: (entity: HaEntityLike | undefined) => number | null = readPowerWModel;

/**
 * Is there anything for the energy page to show? The page and the navigation
 * both ask here: with a check of its own in either, the energy entry could
 * appear in the menu and open on "not configured", or the other way round.
 */
export function isEnergyConfigured(config: EnergyConfig | null | undefined): boolean {
  return Boolean(
    config &&
      (config.solar_power ||
        config.grid_power ||
        config.grid_import_power ||
        config.grid_export_power ||
        config.battery_power ||
        config.home_consumption ||
        config.grid_import),
  );
}

/** Every live sensor the page reads, once: the power chart's lines and the flow's figures. */
export function livePowerEntityIds(config: EnergyConfig | null | undefined): string[] {
  if (!config) return [];
  const ids = [
    config.solar_power,
    config.home_consumption,
    config.grid_power,
    config.grid_import_power,
    config.grid_export_power,
    config.battery_power,
    config.battery_charge_power,
    config.battery_discharge_power,
    config.battery_soc,
    config.grid_to_battery_power,
  ].filter((id): id is string => !!id);
  return Array.from(new Set(ids));
}

export interface LivePower {
  /** Watts. null: the sensor is configured but has no reading. */
  solar: number | null;
  /** Percent. */
  batterySoc: number | null;
  /** Watts, positive while charging. */
  battery: number | null;
  /** Watts, positive while importing. */
  grid: number | null;
  /** Watts: the configured house sensor, or the balance of the others. */
  home: number | null;
  /** Watts from the grid into the battery; undefined when not configured or without a reading. */
  gridToBattery: number | undefined;
}

type Lookup = { get(id: string): HaEntityLike | undefined };

/** The live figures, in the page's older shape: a sensor that is not configured counts as nothing flowing (0). */
export function livePower(config: EnergyConfig | null | undefined, entities: Lookup): LivePower {
  const c = config ?? {};
  const live = liveEnergy(c, entities);
  const nodes = configuredNodes(c);
  const orZero = (node: "solar" | "battery" | "grid", v: number | null) => (nodes.has(node) ? v : 0);
  const homeInputs = nodes.has("solar") || nodes.has("grid") || !!c.home_consumption;
  return {
    solar: orZero("solar", live.solarW),
    batterySoc: c.battery_soc ? live.socPct : 0,
    battery: orZero("battery", live.batteryW),
    grid: orZero("grid", live.gridW),
    home: homeInputs ? live.homeW : 0,
    gridToBattery: live.gridToBatteryW ?? undefined,
  };
}
