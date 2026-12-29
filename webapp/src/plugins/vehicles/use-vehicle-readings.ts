"use client";

import { useMemo } from "react";
import { useHomeAssistantStatus } from "@/hooks/use-home-assistant";
import { useEntities } from "@/hooks/use-ha-states";
import { isHaConnected } from "@/lib/ha-connection";
import type { HAEntity } from "@/types/home-assistant";
import type { Vehicle } from "@/types/database";
import { isVehicleConfigured, normaliseVehicleConfig, type VehicleConfig } from "./config";
import { pluggedInOf, readVehicle, vehicleEntityIds, type VehicleReadings } from "./readings";

export interface VehicleReadingsResult {
  config: VehicleConfig;
  readings: VehicleReadings;
  /** The car's entities by id, as the family's poll has them. */
  entities: ReadonlyMap<string, HAEntity>;
  /** Plugged in, from the plug entity or the charging state; null when nothing says. */
  pluggedIn: boolean | null;
  haConnected: boolean;
  /** Set up enough to show (`isVehicleConfigured`). */
  configured: boolean;
  /** The poll has not answered yet. */
  isLoading: boolean;
  /** The poll's last attempt failed: the readings are missing, or old. */
  failed: boolean;
  /** It failed because Home Assistant refused the saved token. */
  tokenRejected: boolean;
  isFetching: boolean;
  refetch: () => void;
}

const NO_CONFIG = {};

/**
 * One car, read: its config as stored, the readings every view of a car
 * shows, and the entities behind them. A selector over the family's one poll
 * (`["ha-states", familyId]`, hooks/use-ha-states.ts), so the card, the strip
 * of cars and the Home menu's cars line ask Home Assistant once between them.
 */
export function useVehicleReadings(vehicle: Vehicle | undefined): VehicleReadingsResult {
  const raw = vehicle?.config ?? NO_CONFIG;
  const config = useMemo(() => normaliseVehicleConfig(raw), [raw]);
  const { data: settings } = useHomeAssistantStatus();
  const haConnected = isHaConnected(settings);
  const configured = isVehicleConfigured(config);
  const ids = useMemo(() => vehicleEntityIds(config), [config]);
  const { entities: list, isLoading, isError, tokenRejected, isFetching, refetch } = useEntities(ids);
  const entities = useMemo(() => new Map(list.map((e) => [e.entity_id, e])), [list]);
  const readings = useMemo(() => readVehicle(config, entities), [config, entities]);
  const pluggedIn = useMemo(() => pluggedInOf(config, readings), [config, readings]);
  return {
    config,
    readings,
    entities,
    pluggedIn,
    haConnected,
    configured,
    isLoading: haConnected && isLoading,
    failed: haConnected && isError,
    tokenRejected,
    isFetching,
    refetch,
  };
}
