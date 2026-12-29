"use client";

import { TYPE } from "@/components/type-scale";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Settings, Sun, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { ErrorState } from "@/components/error-state";
import { HaPollNotice } from "@/components/home-assistant/ha-poll-notice";
import { EnergyFlow } from "@/components/home-assistant/energy-flow";
import {
  useHomeAssistantStatus,
  useEnergyConfig,
  useEnergyPeriodStats,
  useEnergySeries,
  useFamilyDayStart,
} from "@/hooks";
import { useCurrency } from "@/hooks/use-currency";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useFamilyStore } from "@/stores/family-store";
import { includesWallbox } from "@/plugins/energy/model";
import { isEnergyConfigured, livePowerEntityIds } from "@/plugins/energy/live-power";
import { useLiveEnergy } from "@/plugins/energy/use-live-energy";
import { EnergyNowLine } from "./energy-now-line";
import { EnergyCharts, useEnergySeriesPlan, type TimePeriod } from "./energy-charts";
import {
  BatteryInsights,
  PeriodStatistics,
  QuickFigures,
  counterIds,
  enteredPrices,
  figureContext,
  totalsFromBuckets,
} from "./energy-figures";

const PERIODS: TimePeriod[] = ["today", "week", "month", "year"];

function TilesSkeleton({ count }: { count: number }) {
  return (
    <div className="grid grid-cols-2 gap-3" aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} className="h-[76px] rounded-2xl" />
      ))}
    </div>
  );
}

/**
 * The period selector and charts come first. The live flow and the period's
 * figures sit side by side on wide screens and stack on phones. Only show
 * money for configured prices, in the family's currency.
 */
export function EnergyPage() {
  const t = useTranslations("energy");
  const locale = useIntlLocale();
  const queryClient = useQueryClient();
  const familyId = useFamilyStore((s) => s.family?.id);
  const { data: settings, isLoading: loadingSettings } = useHomeAssistantStatus();
  const energyConfig = useEnergyConfig();
  const { currency: householdCurrency } = useCurrency();
  const [period, setPeriod] = useState<TimePeriod>("today");
  const dayStart = useFamilyDayStart();

  const isConnected = !!settings?.url && !!settings?.access_token;
  // The navigation asks the same question (plugins/energy/live-power.ts).
  const isConfigured = isEnergyConfigured(energyConfig);
  const enabled = isConnected && isConfigured;
  const config = useMemo(() => energyConfig ?? {}, [energyConfig]);

  // Every live sensor, from the family's shared snapshot (as Home's box and menu line read it).
  const {
    live,
    evW,
    isLoading: loadingLive,
    failed: liveFailed,
    tokenRejected,
    isFetching,
    refetch: refetchLive,
  } = useLiveEnergy(config, enabled, { cars: true });
  // The same sensors, for the power chart's default lines.
  const powerEntityIds = useMemo(() => livePowerEntityIds(config), [config]);

  // Today's totals are live (the history path); the other periods add up
  // the same day or month buckets the bars are drawn from.
  const isToday = period === "today";
  const counters = useMemo(() => counterIds(config), [config]);
  const todayStats = useEnergyPeriodStats(enabled ? config : undefined, "today");
  // The same ids the charts ask for (one request per period, not two).
  const plan = useEnergySeriesPlan(config);
  const periodSeries = useEnergySeries(isToday ? "week" : period, plan.ids, { enabled: enabled && !isToday });
  const yesterdaySeries = useEnergySeries("yesterday", counters, { enabled: enabled && isToday });

  const prices = enteredPrices(config);
  const currency = config.currency?.trim() || householdCurrency;
  const totals = isToday
    ? todayStats.totals
    : totalsFromBuckets(config, periodSeries.data?.buckets ?? [], periodSeries.data?.missing);
  // Yesterday is the first of the two buckets; without it there is no trend.
  const yesterday =
    isToday && yesterdaySeries.data ? totalsFromBuckets(config, yesterdaySeries.data.buckets, yesterdaySeries.data.missing, 0) : undefined;
  const ctx = figureContext(totals, prices, currency, locale, yesterday);

  const statsFailed = isToday ? todayStats.error !== null : periodSeries.isError;
  const statsLoading = isToday ? todayStats.isLoading : periodSeries.isLoading;
  const retryStats = () => (isToday ? todayStats.refetch() : void periodSeries.refetch());

  const periodLabel =
    period === "today" ? t("periodToday") : period === "week" ? t("periodWeek") : period === "year" ? t("periodYear") : t("periodMonth");

  // The refresh button asks Home Assistant again for what the page shows:
  // the live states, the totals and the charts.
  const refresh = () => {
    void refetchLive();
    if (isToday) {
      todayStats.refetch();
      void queryClient.invalidateQueries({ queryKey: ["home-assistant-history-multi", familyId] });
    } else {
      void queryClient.invalidateQueries({ queryKey: ["ha-energy-series", familyId, period] });
    }
  };

  if (loadingSettings) {
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-80 w-full rounded-xl" />
        <TilesSkeleton count={4} />
      </div>
    );
  }

  if (!isConnected || !isConfigured) {
    const connected = isConnected;
    const Icon = connected ? Sun : Zap;
    return (
      <Card>
        <CardContent className="px-4 py-8 text-center sm:px-8">
          <Icon className="mx-auto mb-4 size-16 rounded-2xl bg-primary/10 p-4 text-primary" />
          <h2 className={`mb-2 ${TYPE.section}`}>{connected ? t("notConfiguredTitle") : t("notConnectedTitle")}</h2>
          <p className="mb-6 text-muted-foreground">{connected ? t("notConfiguredDescription") : t("notConnectedDescription")}</p>
          <Button asChild className="h-auto min-h-11 whitespace-normal rounded-xl">
            <Link href={connected ? "/settings/energy" : "/settings/homeassistant"}>
              <Settings className="mr-2 size-4" />
              {connected ? t("notConfiguredAction") : t("notConnectedAction")}
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Above everything: the charts and the totals come from Home Assistant as well. */}
      {liveFailed && <HaPollNotice readOnly tokenRejected={tokenRejected} onRetry={refresh} retrying={isFetching} />}
      <SegmentedControl data-testid="energy-period" value={period} onValueChange={(v) => setPeriod(v as TimePeriod)} className="household-switch h-auto w-full flex-wrap sm:w-auto sm:self-start" aria-label={t("periodAria")}>
        {PERIODS.map((p) => (
          <SegmentedControlItem key={p} value={p} className="min-h-11 flex-1 px-2 sm:px-4">
            {p === "today" ? t("tabToday") : p === "week" ? t("tabWeek") : p === "month" ? t("tabMonth") : t("tabYear")}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      <EnergyCharts
        config={config}
        period={period}
        periodLabel={periodLabel}
        enabled={enabled}
        powerEntityIds={powerEntityIds}
        batterySoc={live.socPct}
        dayStart={dayStart}
      />

      <div data-testid="energy-top" className="grid gap-6 xl:grid-cols-2 xl:items-start">
        <Card data-testid="energy-flow-card">
          <CardContent className="flex flex-col gap-4 p-4 sm:p-6">
            <h2 className={TYPE.section}>{t("nowHeading")}</h2>
            {loadingLive ? (
              <div data-testid="energy-live-loading" className="flex flex-col gap-4" aria-busy="true">
                <Skeleton className="h-7 w-3/4" />
                <Skeleton className="mx-auto aspect-[320/408] w-full max-w-lg rounded-xl xl:max-w-md" />
              </div>
            ) : (
              <>
                <EnergyNowLine live={live} size="page" />
                {/* Narrower beside the figures: at full column width its text outgrew the page's. */}
                <EnergyFlow live={live} evW={evW} evIncluded={includesWallbox(config)} className="xl:max-w-md" />
              </>
            )}
          </CardContent>
        </Card>

        <section data-testid="energy-figures" className="flex flex-col gap-4">
          {statsFailed ? (
            <ErrorState className="py-6" message={t("statsLoadFailed")} onRetry={retryStats} />
          ) : statsLoading ? (
            <TilesSkeleton count={4} />
          ) : (
            <>
              <QuickFigures ctx={ctx} />
              <PeriodStatistics ctx={ctx} heading={t("statisticsHeading", { period: periodLabel })} />
            </>
          )}
        </section>
      </div>

      {/* Not when the totals failed: the error above says so. */}
      {!statsFailed && !statsLoading && <BatteryInsights ctx={ctx} />}

      <div className="flex items-center justify-end gap-2">
        <span className="mr-auto text-xs text-muted-foreground">{t("footerAutoRefresh")}</span>
        {isFetching && (
          <Badge variant="outline" className="text-xs">
            <RefreshCw className="mr-1 size-3 animate-spin" />
            {t("refreshingBadge")}
          </Badge>
        )}
        <Button variant="ghost" size="icon" className="size-11" onClick={refresh} disabled={isFetching} aria-label={t("refreshAria")}>
          <RefreshCw className={`size-5 ${isFetching ? "animate-spin" : ""}`} />
        </Button>
      </div>
    </div>
  );
}
