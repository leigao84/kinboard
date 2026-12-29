"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Car, Zap } from "lucide-react";
import { useTranslations } from "next-intl";
import { useVehicles } from "@/hooks/use-vehicles";
import { useScreensaverCovers } from "@/hooks/use-screensaver-covers";
import { useIsPluginEnabled } from "@/hooks/use-enabled-plugins";
import { formatReading, READING_DIGITS } from "@/plugins/vehicles/entity-read";
import { batteryTone, BATTERY_TEXT } from "@/plugins/vehicles/readings";
import { useVehicleReadings } from "@/plugins/vehicles/use-vehicle-readings";
import { getDriver } from "@/plugins/vehicles/drivers/registry";
import type { HomeWidgetProps } from "./shared";
import { HomeCard, HomeSetUp, HOME_AT_FOOT, HOME_CARD_CORNER } from "./frame";
import { CapFit, useShrinkStep } from "./rest-shared";
import { useIntlLocale } from "@/hooks/use-intl-locale";

/** As the card: one car at a time, the next every eight seconds. */
const ROTATE_INTERVAL_MS = 8000;

/** Richest first: the car's picture; the range or charging power; the charge alone. Its name is the title. */
const STEPS = [
  { image: true, side: true },
  { image: false, side: true },
  { image: false, side: false },
] as const;

/**
 * The vehicles card in a box (RFC-022 §3.1, fixed): the shared title row
 * with the car's name (the name the card shows, one car at a time), then
 * the charge large, the range (or the charging power) and its picture
 * while the box has room for them. The whole box opens /vehicles, as the
 * card does, so it is one target of any size.
 */
export function VehiclesHomeWidget({ box }: HomeWidgetProps) {
  const t = useTranslations("dashboard.pluginDiscover");
  const tGeneric = useTranslations("vehicles.card");
  const intlLocale = useIntlLocale();
  const enabled = useIsPluginEnabled("vehicles");
  const { data: vehicles = [] } = useVehicles();
  const [activeIdx, setActiveIdx] = useState(0);

  const covered = useScreensaverCovers();
  useEffect(() => {
    if (covered || vehicles.length <= 1) return;
    const id = setInterval(() => setActiveIdx((i) => (i + 1) % vehicles.length), ROTATE_INTERVAL_MS);
    return () => clearInterval(id);
  }, [covered, vehicles.length]);

  const v = vehicles[activeIdx >= vehicles.length ? 0 : activeIdx];
  // The car as every view of it reads it (plugins/vehicles/use-vehicle-readings.ts):
  // the family's one poll, the shared config model, "set up" meaning a battery entity.
  const { haConnected, configured, readings: r } = useVehicleReadings(v);
  const ref = useRef<HTMLDivElement>(null);
  const step = useShrinkStep(ref, STEPS.length, [box.width, box.height, v?.id, r.charging, Boolean(r.range), Boolean(r.battery)]);
  const s = STEPS[step];

  if (!enabled) {
    return <HomeSetUp icon={Car} title={t("vehiclesName")} description={t("vehiclesDisabled")} href="/settings/plugins" testId="home-vehicles" />;
  }
  if (!v) {
    return <HomeSetUp icon={Car} title={t("vehiclesName")} description={t("vehiclesEmpty")} href="/vehicles" testId="home-vehicles" />;
  }
  if (!haConnected || !configured) {
    return (
      <HomeSetUp icon={Car}
        title={v.nickname}
        description={tGeneric(haConnected ? "notConfigured" : "haNotConnected")}
        href="/vehicles"
        testId="home-vehicles"
      />
    );
  }

  // No reading is a dash in a neutral colour, not a red 0.
  const batteryColor = BATTERY_TEXT[batteryTone(r.battery)];
  const image = v.image_url ?? getDriver(v.vendor)?.defaultImage ?? null;

  return (
    <Link href="/vehicles" className={`block size-full ${HOME_CARD_CORNER} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50`} data-testid="home-vehicles">
      <HomeCard ref={ref} step={step} icon={Car} title={v.nickname} chevron bodyClassName={`${HOME_AT_FOOT} gap-[0.4em]`}>
        {s.image && (
          <div className="flex min-h-[3em] flex-1 items-center justify-center">
            {image ? (
              <img src={image} alt="" className="max-h-full max-w-full object-contain drop-shadow-lg" style={{ maxHeight: "100%" }} />
            ) : (
              <Car className="size-[2.5em] text-muted-foreground" aria-hidden="true" />
            )}
          </div>
        )}
        <CapFit box={box} active={step === STEPS.length - 1} deps={[r.battery?.value]}>
        <div className="flex shrink-0 items-end justify-between gap-[0.6em]">
          <div className="min-w-0">
            <p className={`whitespace-nowrap home-display font-bold leading-none tabular-nums ${batteryColor}`}>
              {r.battery ? Math.round(r.battery.value) : "—"}
              {r.battery && <span className="home-body text-muted-foreground">%</span>}
            </p>
          </div>
          {s.side && (
            <div className="shrink-0 text-right">
              {r.charging ? (
                <span className="flex items-center gap-[0.2em] whitespace-nowrap text-energy-grid">
                  <Zap className="size-[0.9em]" aria-hidden="true" />
                  <span className="home-body font-semibold">
                    {formatReading(r.power, { digits: READING_DIGITS.power, locale: intlLocale })}
                  </span>
                </span>
              ) : (
                <span className="whitespace-nowrap home-value font-semibold tabular-nums">
                  {formatReading(r.range, { digits: READING_DIGITS.distance, locale: intlLocale })}
                </span>
              )}
            </div>
          )}
        </div>
        </CapFit>
      </HomeCard>
    </Link>
  );
}
