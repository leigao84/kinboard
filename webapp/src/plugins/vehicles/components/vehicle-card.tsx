"use client";

import { BusyIcon } from "@/components/busy-icon";
import { TYPE } from "@/components/type-scale";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useTimeZone, useTranslations } from "next-intl";
import { Car, CircleDot, MapPin, RefreshCw, Settings, Zap, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { EntityTile, ValueTile } from "@/components/home-assistant/entity-tile";
import { HaPollNotice } from "@/components/home-assistant/ha-poll-notice";
import { EntityDetailSheet } from "@/components/home-assistant/entity-detail-sheet";
import { useEntityAction } from "@/hooks/use-entity-action";
import { invalidateHaStates } from "@/hooks/use-ha-states";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useTimeFormat } from "@/hooks/use-time-format";
import { useFamilyStore } from "@/stores/family-store";
import type { TileControl } from "@/lib/ha/domains";
import type { Vehicle } from "@/types/database";
import { chargeEtaClock } from "../charge-eta";
import { vehicleControls, type VehicleConfig } from "../config";
import { convertPressure, formatReading, READING_DIGITS } from "../entity-read";
import { BATTERY_FILL, BATTERY_TEXT, batteryTone, vehicleZone } from "../readings";
import { useVehicleReadings } from "../use-vehicle-readings";
import { VehicleHistory } from "./vehicle-history";
import { VehiclePicture } from "./vehicle-picture";

/** The status tiles, in the order the card shows them: the controls first. */
const STATUS_TILES = [
  ["locked", "lock"],
  ["climate_state", "climate"],
  ["charge_switch_entity", "chargingSwitch"],
  ["doors", "doors"],
  ["windows", "windows"],
  ["trunk", "trunk"],
  ["frunk", "frunk"],
  ["inside_temperature", "inside"],
  ["outside_temperature", "outside"],
  ["odometer", "odometer"],
] as const satisfies ReadonlyArray<readonly [keyof VehicleConfig, string]>;

/**
 * One card for every car, whatever its vendor: the picture with the charge,
 * when it will be full and the range; the car's state as tiles — the lock,
 * the air conditioning and charging among them, driveable only when the
 * household switched control on for this car (`allow_control`, refused by
 * the server otherwise); where it is as a place name; and what this charge
 * and the last days looked like.
 *
 * Every tap goes through this card's one `useEntityAction`: the tile flips
 * at once, Unlock asks first, a refusal is the one failure toast. With
 * control off every tile opens its sheet read-only, so the sheet is not a
 * way round the setting.
 */
export function VehicleCard({ vehicle }: { vehicle: Vehicle }) {
  const t = useTranslations("vehicles.card");
  const intlLocale = useIntlLocale();
  const timeZone = useTimeZone();
  // The household's clock (24-hour unless it chose otherwise), in its language.
  const { clockLocale } = useTimeFormat();
  const qc = useQueryClient();
  const familyId = useFamilyStore((s) => s.family?.id);
  const { config, readings: r, entities, pluggedIn, haConnected, configured, isLoading, failed, tokenRejected, isFetching, refetch } =
    useVehicleReadings(vehicle);
  const action = useEntityAction(entities);
  const [opened, setOpened] = useState<{ id: string; label: string } | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  // The clock "Full at" counts from, moved on each minute while the card is up.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(tick);
  }, []);

  /**
   * Entity id → the control the car's settings allow on it; absent = read
   * only. Keyed in lower case, as Home Assistant reads an id, and looked up
   * the same way (`controlOf`), so a config typed with capitals and the id
   * Home Assistant reports agree.
   */
  const controls = useMemo(
    () => new Map<string, TileControl>(vehicleControls(config).map((c) => [c.entityId.toLowerCase(), c.control])),
    [config],
  );
  const controlOf = (id: string): TileControl | undefined => controls.get(id.toLowerCase());

  if (!haConnected || !configured) {
    return (
      <Card>
        <div className="p-8 text-center">
          <Car className="mx-auto mb-4 size-12 text-muted-foreground opacity-50" aria-hidden="true" />
          <p className="mb-6 text-muted-foreground">{t(haConnected ? "notConfigured" : "haNotConnected")}</p>
          <Button asChild className="min-h-11">
            <Link href={haConnected ? `/settings/vehicles/${vehicle.id}` : "/settings/homeassistant"}>
              <Settings className="mr-2 size-4" aria-hidden="true" />
              {t(haConnected ? "notConfiguredAction" : "haNotConnectedAction")}
            </Link>
          </Button>
        </div>
      </Card>
    );
  }

  // The car's states are on their way: the card's shape, not a card of
  // dashes that a moment later turns into the real values.
  if (isLoading) {
    return (
      <div className="flex flex-col gap-6" data-testid="vehicle-loading" aria-busy="true">
        <Card>
          <div className="flex flex-col gap-6 p-6">
            <Skeleton className="mx-auto h-36 w-full max-w-lg sm:h-52 rounded-xl" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-2 w-full rounded-full" />
          </div>
        </Card>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-[76px] rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  const battery = r.battery?.value ?? null;
  const tone = batteryTone(r.battery);
  const limit = r.chargeLimit && r.chargeLimit.value > 0 ? Math.round(r.chargeLimit.value) : null;
  const eta = r.charging ? chargeEtaClock(r.minutesToFull, new Date(now), clockLocale, timeZone) : null;
  // Charging: when it is full (the limit is the bar's label, said once).
  // Not charging only when something says so; a car with no charging entity
  // says nothing, and one whose charging state cannot be read is a dash.
  const chargingKnown = r.chargingState !== null || r.power !== null;
  const chargingConfigured = Boolean(config.charging_state || config.plugged_in || config.charging_rate || config.charger_power);
  const chargingLine = r.charging
    ? // Held together with no-break spaces, so a phone never wraps "Full at" from its time.
      (eta ? (eta.day ? t("fullAtDay", { day: eta.day, time: eta.time }) : t("fullAt", { time: eta.time })) : t("charging")).replace(/ /g, "\u00a0")
    : pluggedIn === true
      ? t("pluggedIn")
      : pluggedIn === false
        ? t("notPluggedIn")
        : chargingKnown
          ? t("notCharging")
          : chargingConfigured
            ? "—"
            : null;

  const zone = vehicleZone(config.location, config.location ? entities.get(config.location) : undefined);
  const zoneText = zone === null ? null : zone.kind === "home" ? t("home") : zone.kind === "away" ? t("away") : zone.name;

  // All four corners come from the same integration, so they share a unit;
  // the household may pick another, which is a real conversion.
  const tyreUnit = config.tire_pressure_unit ?? "source";
  const corners = (["fl", "fr", "rl", "rr"] as const).map((c) => [c, convertPressure(r.tyres[c], tyreUnit)] as const);
  const hasTyres = Boolean(config.tire_pressure_fl || config.tire_pressure_fr || config.tire_pressure_rl || config.tire_pressure_rr);
  const statusTiles = STATUS_TILES.flatMap(([key, label]) => {
    const id = config[key];
    return typeof id === "string" && id.includes(".") ? [{ key, id, label }] : [];
  });
  const unit = corners.find(([, reading]) => reading?.unit)?.[1]?.unit ?? null;
  const tyreText = corners
    .map(([c, reading]) => `${t(`tyre_${c}`)} ${formatReading(reading ? { value: reading.value, unit: null } : null, { digits: READING_DIGITS.pressure, locale: intlLocale })}`)
    .join(" · ") + (unit ? ` ${unit}` : "");
  const tyreTone = corners.every(([, reading]) => reading === null) ? "unknown" : "idle";

  const refresh = async () => {
    setRefreshing(true);
    setRefreshToken((n) => n + 1);
    try {
      await invalidateHaStates(qc, familyId);
    } finally {
      setRefreshing(false);
    }
  };

  const open = opened ? entities.get(opened.id) : undefined;
  const tileName = (key: string) => t(key);

  return (
    <div className="flex flex-col gap-6" data-testid="vehicle-card">
      {/* Otherwise a card of dashes looks like a car that is set up wrongly. */}
      {failed && <HaPollNotice readOnly tokenRejected={tokenRejected} onRetry={refetch} retrying={isFetching} />}
      <Card className="vehicle-overview">
        <div className="p-4 sm:p-6">
          <div className="mb-2 flex items-center justify-end gap-2">
            {r.online !== null && (
              <Badge
                variant="outline"
                className={r.online ? "border-success/50 text-success-strong" : "border-muted-foreground/50 text-muted-foreground"}
              >
                {r.online ? t("online") : t("asleep")}
              </Badge>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="min-h-11 min-w-11"
              onClick={() => void refresh()}
              disabled={refreshing}
              aria-label={t("refresh")}
            >
              <BusyIcon busy={refreshing} icon={RefreshCw} className="size-5" />
            </Button>
          </div>

          <div className="mb-4 flex justify-center">
            <VehiclePicture vehicle={vehicle} className="h-36 w-full max-w-lg sm:h-52" />
          </div>

          <div className="mb-4 flex flex-wrap items-end justify-between gap-x-3 gap-y-3 sm:gap-x-6">
            <div>
              <p className={`text-4xl font-bold tabular-nums ${BATTERY_TEXT[tone]}`} data-testid="vehicle-battery">
                {battery === null ? "—" : Math.round(battery)}
                {battery !== null && <span className="text-lg text-muted-foreground">%</span>}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">{t("battery")}</p>
            </div>
            <div className="min-w-0 flex-1 text-center">
              {r.charging && (
                <p className="flex items-center justify-center gap-1.5 text-lg font-semibold text-energy-grid">
                  <Zap className="size-4" aria-hidden="true" />
                  {formatReading(r.power, { digits: READING_DIGITS.power, locale: intlLocale })}
                </p>
              )}
              {chargingLine !== null && (
                <p className={r.charging ? "text-sm text-muted-foreground" : "text-lg font-semibold text-muted-foreground"} data-testid="vehicle-charging">
                  {chargingLine}
                </p>
              )}
            </div>
            <div className="text-right">
              <p className="text-3xl font-semibold tabular-nums">{formatReading(r.range, { digits: READING_DIGITS.distance, locale: intlLocale })}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t("range")}</p>
            </div>
          </div>

          <div className="relative h-2 overflow-hidden rounded-full bg-muted">
            <div
              className={`absolute inset-y-0 left-0 rounded-full transition-all duration-500 ${BATTERY_FILL[tone]}`}
              style={{ width: `${Math.min(100, battery ?? 0)}%` }}
            />
            {limit !== null && (
              <div
                className="absolute inset-y-0 w-0.5 bg-foreground/50"
                style={{ left: `${Math.min(100, limit)}%` }}
                title={t("chargeLimit", { percent: limit })}
              />
            )}
          </div>
          {limit !== null && <p className="mt-1 text-right text-xs text-muted-foreground">{t("chargeLimit", { percent: limit })}</p>}
        </div>
      </Card>

      {(statusTiles.length > 0 || hasTyres || zoneText !== null) && (
        <section aria-label={t("statusHeading")}>
          <h2 className={`mb-3 ${TYPE.section}`}>{t("statusHeading")}</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="vehicle-tiles">
            {statusTiles.map(({ key, id, label }) => (
              <EntityTile
                key={key}
                entityId={id}
                entity={entities.get(id)}
                displayState={action.displayState(id)}
                unconfirmed={action.unconfirmed(id)}
                name={tileName(label)}
                size="regular"
                loading={false}
                onOpen={() => setOpened({ id, label: tileName(label) })}
                run={action.run}
                control={controlOf(id) ?? "none"}
              />
            ))}
            {hasTyres && <ValueTile icon={CircleDot as LucideIcon} label={t("tyres")} value={tyreText} tone={tyreTone} size="regular" />}
            {zoneText !== null && <ValueTile icon={MapPin as LucideIcon} label={t("location")} value={zoneText} tone="idle" size="regular" />}
          </div>
        </section>
      )}

      <VehicleHistory config={config} readings={r} enabled={haConnected && configured} refreshToken={refreshToken} />

      {open && (
        <EntityDetailSheet
          open
          onOpenChange={(next) => !next && setOpened(null)}
          entity={open}
          displayName={opened?.label}
          roomName={vehicle.nickname}
          action={action}
          readOnly={controlOf(open.entity_id) === undefined}
        />
      )}
      {action.dialog}
    </div>
  );
}
