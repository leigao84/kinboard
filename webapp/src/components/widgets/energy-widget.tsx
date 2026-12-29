"use client";

import Link from "next/link";
import { ChevronRight, Zap } from "lucide-react";
import { useTranslations } from "next-intl";
import { WidgetCard } from "@/components/widget-card";
import { EnergyNowLine } from "@/plugins/energy/components/energy-now-line";
import { EnergyHomeFigures } from "@/plugins/energy/components/energy-home-figures";
import { energyNowParts } from "@/plugins/energy/model";
import { useEnergyAtHome } from "@/plugins/energy/use-live-energy";
import { PluginDiscoverCard } from "./plugin-discover-card";

/**
 * The dashboard's energy card, behind the Settings -> Widgets switch the
 * designed Home's `energy` box shares: today's solar and the battery's
 * charge, and what the house does right now, one link to /energy. The same
 * reading as the box (`useEnergyAtHome`); not set up, it is the discover
 * card that says what is missing.
 */
export function EnergyWidget() {
  const t = useTranslations("energy");
  const tDiscover = useTranslations("dashboard.pluginDiscover");
  const { state, live, solarTodayKWh, socPct } = useEnergyAtHome();

  if (state === "disabled") {
    return (
      <PluginDiscoverCard
        pluginId="energy"
        icon={Zap}
        title={tDiscover("energyName")}
        description={tDiscover("energyDisabled")}
        ctaLabel={tDiscover("enableCta")}
        ctaHref="/settings/plugins"
      />
    );
  }
  if (state === "disconnected" || state === "unconfigured") {
    return (
      <PluginDiscoverCard
        pluginId="energy"
        icon={Zap}
        title={tDiscover("energyName")}
        description={t(state === "disconnected" ? "notConnectedDescription" : "notConfiguredDescription")}
        ctaLabel={tDiscover("addCta")}
        ctaHref={state === "disconnected" ? "/settings/homeassistant" : "/settings/energy"}
      />
    );
  }

  // The charge is a figure here, so the line does not say it again.
  const lineLive = socPct !== undefined ? { ...live, socPct: null } : live;
  return (
    <Link href="/energy" className="block h-full" data-testid="energy-widget">
      <WidgetCard icon={Zap} title={t("title")} headerRight={<ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />} className="h-full">
        {state === "ready" && (
          <>
            <EnergyHomeFigures
              solarTodayKWh={solarTodayKWh}
              socPct={socPct}
              labels
              icons
              valueClassName="text-2xl"
              unitClassName="text-sm font-normal text-muted-foreground"
              labelClassName="text-xs"
              iconClassName="size-5 shrink-0"
            />
            {energyNowParts(lineLive).length > 0 ? (
              <EnergyNowLine live={lineLive} size="compact" steady className="text-muted-foreground" />
            ) : (
              solarTodayKWh === undefined && socPct === undefined && <p className="text-sm text-muted-foreground">—</p>
            )}
          </>
        )}
      </WidgetCard>
    </Link>
  );
}
