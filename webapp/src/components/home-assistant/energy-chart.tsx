"use client";

import { useMemo } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import type { EntityHistory } from "@/types/home-assistant";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formatNumber } from "@/i18n/format-number";
import { HistoryChart, HistoryLegend, HistoryTooltip } from "./history-chart";
import { energySeries, widestValue, type ChartLine, type HistoryPeriod } from "./history-series";

interface EnergyChartProps {
  histories: EntityHistory[];
  lines: ChartLine[];
  height?: number;
  className?: string;
  period: HistoryPeriod;
}

// Format energy values (delta values are typically small, like 0.1-2 kWh per interval)
const formatEnergy = (value: number, locale: string): string => {
  if (Math.abs(value) >= 100) {
    return `${formatNumber(value, locale, 0)} kWh`;
  }
  if (Math.abs(value) >= 10) {
    return `${formatNumber(value, locale, 1)} kWh`;
  }
  return `${formatNumber(value, locale, 2)} kWh`;
};

/**
 * Width of the y-axis. Its labels carry one decimal, and recharts rounds its
 * ticks outward past the data, so this measures the longest label it could
 * actually produce.
 */
const axisWidth = (widest: number) => Math.max(40, (Math.round(widest).toFixed(1).length + 1) * 8 + 14);

export function EnergyChart({ histories, lines, height = 280, className, period }: EnergyChartProps) {
  const intlLocale = useIntlLocale();
  const rows = useMemo(() => energySeries(histories, lines, period), [histories, lines, period]);

  return (
    <HistoryChart
      rows={rows}
      lines={lines}
      period={period}
      height={height}
      className={className}
      formatValue={(value) => formatEnergy(value, intlLocale)}
      formatTick={(value) => formatNumber(value, intlLocale, 1)}
      yAxisWidth={axisWidth(widestValue(rows))}
      gradientId="energy-gradient"
      areaOpacity={0.3}
    />
  );
}

export interface EnergyBarsProps {
  buckets: Array<{ start: number; byId: Record<string, number | null> }>;
  lines: ChartLine[];
  granularity: "day" | "month";
  /** The family's time zone, the one the buckets are cut in: the labels read the same days. */
  zone?: string;
  height?: number;
  className?: string;
}

/**
 * Energy per day or per month, as grouped bars, from Home Assistant's
 * long-term statistics. A bucket with no value for a line is a gap, not a 0.
 */
export function EnergyBars({ buckets, lines, granularity, zone, height = 280, className }: EnergyBarsProps) {
  const intlLocale = useIntlLocale();

  const data = useMemo(
    () => buckets.map((b) => ({ timestamp: b.start, ...b.byId })),
    [buckets],
  );

  const formatTick = (ts: number) =>
    granularity === "month"
      ? new Date(ts).toLocaleDateString(intlLocale, { month: "short", timeZone: zone })
      : new Date(ts).toLocaleDateString(intlLocale, { ...(buckets.length <= 7 ? { weekday: "short" } : { day: "2-digit" }), timeZone: zone });

  const formatTooltipTime = (ts: number) =>
    granularity === "month"
      ? new Date(ts).toLocaleDateString(intlLocale, { month: "long", year: "numeric", timeZone: zone })
      : new Date(ts).toLocaleDateString(intlLocale, { weekday: "short", day: "2-digit", month: "2-digit", timeZone: zone });

  return (
    <div className={className}>
      <HistoryLegend lines={lines} />
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} margin={{ top: 5, right: 5, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" opacity={0.1} />
          <XAxis
            dataKey="timestamp"
            tickFormatter={formatTick}
            tick={{ fontSize: 12, fill: "currentColor", opacity: 0.7 }}
            axisLine={{ stroke: "currentColor", opacity: 0.1 }}
            tickLine={false}
            interval={data.length > 12 ? Math.ceil(data.length / 10) - 1 : 0}
          />
          <YAxis
            tick={{ fontSize: 12, fill: "currentColor", opacity: 0.7 }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(v) => formatNumber(v, intlLocale, 1)}
            width={axisWidth(widestValue(data, lines.map((l) => l.entityId)))}
          />
          <Tooltip
            content={<HistoryTooltip lines={lines} formatValue={(value) => formatEnergy(value, intlLocale)} formatTooltipTime={formatTooltipTime} />}
            cursor={{ fill: "currentColor", fillOpacity: 0.06 }}
          />
          {lines.map((line) => (
            <Bar
              key={line.entityId}
              dataKey={line.entityId}
              fill={line.color}
              radius={[3, 3, 0, 0]}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
