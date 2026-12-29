"use client";

import { useMemo } from "react";
import type { EntityHistory } from "@/types/home-assistant";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formatNumber } from "@/i18n/format-number";
import { HistoryChart } from "./history-chart";
import { powerSeries, widestValue, type ChartLine, type HistoryPeriod } from "./history-series";

interface PowerChartProps {
  histories: EntityHistory[];
  lines: ChartLine[];
  /** Sensors that count the other way (EnergyConfig.invert): their states are flipped before anything else reads them. */
  invertIds?: readonly string[];
  height?: number;
  className?: string;
  period: HistoryPeriod;
  unitKw?: boolean; // If true, values are already in kW (don't divide by 1000)
  curveType?: "monotone" | "stepAfter" | "linear"; // Chart interpolation type
  aggregation?: "avg" | "max"; // How to aggregate values within intervals
}

// Format power values
const formatPower = (value: number, locale: string, unitKw?: boolean): string => {
  if (unitKw) {
    return `${formatNumber(value, locale, 1)} kW`;
  }
  if (Math.abs(value) >= 1000) {
    return `${formatNumber(value / 1000, locale, 1)} kW`;
  }
  return `${formatNumber(Math.round(value), locale)} W`;
};

export function PowerChart({
  histories,
  lines,
  height = 280,
  className,
  period,
  unitKw,
  curveType,
  aggregation,
  invertIds,
}: PowerChartProps) {
  const intlLocale = useIntlLocale();

  // Joined, so a new array with the same ids does not work the rows out again.
  const invertKey = (invertIds ?? []).join(",");
  const rows = useMemo(
    () => powerSeries(histories, lines, period, { aggregation, invertIds: invertKey ? invertKey.split(",") : [] }),
    [histories, lines, period, aggregation, invertKey],
  );

  // Recharts rounds its ticks outward past the data, so allow a digit more
  // than the largest value actually needs.
  const chars = Math.round(widestValue(rows)).toString().length + 1;

  return (
    <HistoryChart
      rows={rows}
      lines={lines}
      period={period}
      height={height}
      className={className}
      formatValue={(value) => formatPower(value, intlLocale, unitKw)}
      formatTick={(value) => `${value}`}
      yAxisWidth={Math.max(40, chars * 8 + 14)}
      gradientId="gradient"
      areaOpacity={0.2}
      curveType={curveType}
      axisUnit={unitKw ? "kW" : undefined}
      zeroLine
    />
  );
}
