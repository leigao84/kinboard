"use client";

import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import { useTranslations } from "next-intl";
import { useTimeFormat } from "@/hooks/use-time-format";
import { cn } from "@/lib/utils";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import type { ChartLine, HistoryPeriod, HistoryRow } from "./history-series";

/*
  The drawing PowerChart and EnergyChart share: axes, tooltip, legend, times.
  Each of them brings its rows (history-series.ts) and how a value is written.
*/

/**
 * The chart's tooltip, declared once at module level so recharts gets the
 * same component on every render (one declared inside the chart was a new
 * type each time, remounted on every render).
 */
export function HistoryTooltip({ active, payload, label, lines, formatValue, formatTooltipTime }: {
  lines: ChartLine[];
  formatValue: (value: number) => string;
  formatTooltipTime: (timestamp: number) => string;
  active?: boolean;
  payload?: Array<{ dataKey: string; value: number; color: string }>;
  label?: number;
}) {
  if (!active || !payload || !label) return null;

  // Find line config for each payload item
  const getLineConfig = (entityId: string) =>
    lines.find(l => l.entityId === entityId);

  return (
    <div className="bg-popover border rounded-lg p-3 elev-md">
      <p className="text-xs font-medium text-muted-foreground mb-2">
        {formatTooltipTime(label)}
      </p>
      <div className="flex flex-col gap-1.5">
        {payload.map((entry, index) => {
          const config = getLineConfig(entry.dataKey);
          if (!config) return null;
          return (
            <div key={index} className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <div
                  className="size-2.5 rounded-full"
                  style={{ backgroundColor: entry.color }}
                />
                <span className="text-sm">{config.label}</span>
              </div>
              <span className="text-sm font-medium tabular-nums">
                {formatValue(entry.value)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The lines' names and colours, above the chart. */
export function HistoryLegend({ lines }: { lines: ChartLine[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 mb-3 px-1">
      {lines.map((line) => (
        <div key={line.entityId} className="flex items-center gap-1.5">
          <div
            className="size-2.5 rounded-full"
            style={{ backgroundColor: line.color }}
          />
          <span className="text-xs text-muted-foreground">{line.label}</span>
        </div>
      ))}
    </div>
  );
}

interface HistoryChartProps {
  rows: HistoryRow[];
  lines: ChartLine[];
  period: HistoryPeriod;
  height: number;
  className?: string;
  /** A value in the tooltip, with its unit. */
  formatValue: (value: number) => string;
  /** A tick of the y-axis. */
  formatTick: (value: number) => string;
  /**
   * Width the y-axis needs for its widest label. Recharts does not grow the
   * axis to fit its ticks: it draws them into the width it was given and clips
   * the overflow, so 1600 W once read "600". Hence measured from the data.
   */
  yAxisWidth: number;
  /** Starts the gradients' ids: two charts on one page may draw the same sensor. */
  gradientId: string;
  areaOpacity: number;
  curveType?: "monotone" | "stepAfter" | "linear";
  /** Written at the top of the y-axis when its ticks carry no unit. */
  axisUnit?: string;
  /** A line at 0, for values that go below it. */
  zeroLine?: boolean;
}

export function HistoryChart({
  rows,
  lines,
  period,
  height,
  className,
  formatValue,
  formatTick,
  yAxisWidth,
  gradientId,
  areaOpacity,
  curveType = "monotone",
  axisUnit,
  zeroLine,
}: HistoryChartProps) {
  const t = useTranslations("homeAutomation.charts");
  const intlLocale = useIntlLocale();
  const { formatTime } = useTimeFormat();

  // Format X-axis based on period
  const formatXAxis = (timestamp: number) => {
    const date = new Date(timestamp);

    if (period === "year" || period === "month") {
      return date.toLocaleDateString(intlLocale, {
        day: "2-digit",
        month: "2-digit",
      });
    }
    if (period === "week") {
      return `${date.toLocaleDateString(intlLocale, { weekday: "short" })} ${formatTime(date)}`;
    }
    return formatTime(date);
  };

  /*
    Times follow the household's 24-hour setting, not the interface language.

    These formatted with `toLocaleTimeString` against the interface locale,
    which takes the clock from the language — so an English install was pinned
    to 12-hour and a German one to 24-hour, whatever the switch under
    Settings → Design said. Same class as
    issue #227: a time drawn somewhere that never asked the setting. Where a
    label carries a date as well, the date keeps its locale formatting and only
    the time comes from `formatTime`.
  */
  const formatTooltipTime = (timestamp: number) => {
    const date = new Date(timestamp);
    if (period === "today") {
      return formatTime(date);
    }
    return `${date.toLocaleDateString(intlLocale, {
      weekday: "short",
      day: "2-digit",
      month: "2-digit",
    })} ${formatTime(date)}`;
  };

  // Calculate tick count based on data
  const getTickInterval = () => {
    const len = rows.length;
    if (len <= 8) return 0;
    if (period === "today") return Math.ceil(len / 8);
    if (period === "week") return Math.ceil(len / 7);
    return Math.ceil(len / 10);
  };

  if (rows.length === 0) {
    return (
      <div className={cn(
        "flex items-center justify-center text-muted-foreground text-sm",
        className
      )} style={{ height }}>
        {t("noDataLong")}
      </div>
    );
  }

  return (
    <div className={className}>
      <HistoryLegend lines={lines} />

      <ResponsiveContainer width="100%" height={height}>
        <AreaChart
          data={rows}
          margin={{ top: 5, right: 5, left: 0, bottom: 0 }}
        >
          <defs>
            {lines.map((line) => (
              <linearGradient
                key={line.entityId}
                id={`${gradientId}-${line.entityId.replace(/\./g, "-")}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor={line.color} stopOpacity={areaOpacity} />
                <stop offset="100%" stopColor={line.color} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>

          <CartesianGrid
            strokeDasharray="3 3"
            vertical={false}
            stroke="currentColor"
            opacity={0.1}
          />

          <XAxis
            dataKey="timestamp"
            tickFormatter={formatXAxis}
            tick={{ fontSize: 12, fill: "currentColor", opacity: 0.7 }}
            axisLine={{ stroke: "currentColor", opacity: 0.1 }}
            tickLine={false}
            interval={getTickInterval()}
            minTickGap={50}
          />

          <YAxis
            tick={{ fontSize: 12, fill: "currentColor", opacity: 0.7 }}
            axisLine={false}
            tickLine={false}
            tickFormatter={formatTick}
            width={yAxisWidth}
            // An offset below 0 puts the label outside the plot area, where the
            // container clips it: "kW" read "W".
            label={axisUnit ? { value: axisUnit, position: "insideTopLeft", offset: 4, style: { fontSize: 11, fill: "currentColor", opacity: 0.6 } } : undefined}
          />

          <Tooltip
            content={<HistoryTooltip lines={lines} formatValue={formatValue} formatTooltipTime={formatTooltipTime} />}
            cursor={{ stroke: "currentColor", strokeOpacity: 0.2 }}
          />

          {zeroLine && <ReferenceLine y={0} stroke="currentColor" strokeOpacity={0.2} />}

          {lines.map((line) => (
            <Area
              key={line.entityId}
              type={curveType}
              dataKey={line.entityId}
              stroke={line.color}
              strokeDasharray={line.dashed ? "5 4" : undefined}
              fill={line.dashed || line.showArea === false ? "transparent" : `url(#${gradientId}-${line.entityId.replace(/\./g, "-")})`}
              strokeWidth={2}
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
