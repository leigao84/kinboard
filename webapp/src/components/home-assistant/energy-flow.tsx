"use client";

import { useEffect, useState } from "react";
import { Sun, Battery, Home, Zap, Car, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formatPercent, formatPowerW } from "@/plugins/energy/components/energy-now-line";
import type { LiveEnergy } from "@/plugins/energy/model";

// Theme-following energy colours (light and dark variants live in globals.css).
const COLOR = {
  solar: "hsl(var(--energy-solar))",
  battery: "hsl(var(--energy-battery))",
  grid: "hsl(var(--energy-grid))",
  home: "hsl(var(--energy-consumption))",
  ev: "hsl(var(--energy-consumption))",
} as const;
const MUTED = "hsl(var(--muted-foreground))";

type Satellite = "solar" | "grid" | "battery" | "ev";

/*
  The geometry, in viewBox units. 320 wide so that at a phone's 390 px — the
  card's content is about 326 px there — a unit is a pixel, and the smallest
  text (15) renders at 15 px. The house is the hub in the middle; what feeds
  it sits above (sun, grid), what it feeds or stores sits below (battery,
  car). Every line runs between a node and the house, so no line crosses a
  label: the upper labels sit above their icons, the lower ones below.
*/
const W = 320;
const R = 24; // node circle radius
const FONT = { label: 15, value: 18, sub: 15 } as const;
const HUB = { x: 160, y: 198, w: 140, h: 96 } as const;
const TOP_Y = 104;
const BOTTOM_Y = 300;
const POS: Record<Satellite, { x: number; y: number; row: "top" | "bottom" }> = {
  solar: { x: 70, y: TOP_Y, row: "top" },
  grid: { x: 250, y: TOP_Y, row: "top" },
  battery: { x: 70, y: BOTTOM_Y, row: "bottom" },
  ev: { x: 250, y: BOTTOM_Y, row: "bottom" },
};
const HEIGHT_WITH_BOTTOM = 408;
const HEIGHT_TOP_ONLY = HUB.y + HUB.h / 2 + 12;

/** Below this a flow is noise, not a flow. */
const MIN_FLOW_W = 30;

/** The line between a node and the house: from the node's circle to the house's edge. */
function link(key: Satellite): { d: string; reverse: string } {
  const p = POS[key];
  const dx = HUB.x - p.x;
  const dy = HUB.y - p.y;
  const len = Math.hypot(dx, dy);
  const sx = p.x + (dx / len) * R;
  const sy = p.y + (dy / len) * R;
  // Where the straight line to the house's centre leaves its box.
  const tBox = Math.min(HUB.w / 2 / Math.abs(dx), HUB.h / 2 / Math.abs(dy));
  const ex = HUB.x - dx * tBox;
  const ey = HUB.y - dy * tBox;
  return { d: `M ${sx} ${sy} L ${ex} ${ey}`, reverse: `M ${ex} ${ey} L ${sx} ${sy}` };
}

interface NodeView {
  key: Satellite;
  icon: LucideIcon;
  label: string;
  value: string;
  sub: string | null;
  color: string;
  /** null: no reading — no line at all. */
  flow: null | { towardHome: boolean; watts: number };
}

/**
 * The energy flow: only what the family has. A sensor that is not configured
 * is not drawn at all (no battery node for a house without one); a configured
 * one without a reading is drawn with "—" and no line; the car appears while
 * a car is charging (`evW`, watts; null when it charges at an unknown rate).
 */
export function EnergyFlow({
  live,
  evW,
  evIncluded,
  className,
}: {
  live: LiveEnergy;
  evW?: number | null;
  /** The house figure already counts the car: its node says it is part of Home, not extra. */
  evIncluded?: boolean;
  className?: string;
}) {
  const t = useTranslations("homeAutomation.charts");
  const locale = useIntlLocale();
  const dash = "—";
  const power = (w: number | null) => (w === null ? dash : formatPowerW(Math.abs(w), locale));

  const nodes: NodeView[] = [];
  if (live.nodes.has("solar")) {
    nodes.push({
      key: "solar",
      icon: Sun,
      label: t("nodeSolar"),
      value: power(live.solarW),
      sub: null,
      color: COLOR.solar,
      flow: live.solarW === null ? null : { towardHome: true, watts: live.solarW },
    });
  }
  if (live.nodes.has("grid")) {
    const g = live.gridW;
    nodes.push({
      key: "grid",
      icon: Zap,
      label: t("nodeGrid"),
      value: power(g),
      sub: g === null || g === 0 ? null : g > 0 ? t("gridImporting") : t("gridExporting"),
      color: COLOR.grid,
      flow: g === null ? null : { towardHome: g >= 0, watts: Math.abs(g) },
    });
  }
  if (live.nodes.has("battery")) {
    const b = live.batteryW;
    const soc = live.socPct === null ? null : formatPercent(live.socPct, locale);
    const subBits: string[] = [];
    if (b !== null && soc) subBits.push(soc);
    if (b !== null && b > 0) subBits.push(t("batteryCharging"));
    if (b !== null && b < 0) subBits.push(t("batteryDischarging"));
    nodes.push({
      key: "battery",
      icon: Battery,
      label: t("nodeBattery"),
      // No power reading (a battery set up with only its charge level, or a
      // power sensor that is offline): the level, if that is known.
      value: b === null && soc ? soc : power(b),
      sub: subBits.length > 0 ? subBits.join(" · ") : null,
      color: COLOR.battery,
      flow: b === null ? null : { towardHome: b <= 0, watts: Math.abs(b) },
    });
  }
  if (evW !== undefined) {
    nodes.push({
      key: "ev",
      icon: Car,
      label: t("nodeEv"),
      value: power(evW),
      sub: evIncluded ? t("evIncluded") : null,
      color: COLOR.ev,
      flow: evW === null ? null : { towardHome: false, watts: evW },
    });
  }

  // The dashes march only while the numbers move: a settled flow keeps its
  // dashed lines, still. On an always-on kitchen display, perpetual motion in
  // the corner stops being information.
  const signature = nodes.map((n) => (n.flow ? Math.round(n.flow.watts / 25) * (n.flow.towardHome ? 1 : -1) : "x")).join(",");
  const [flowing, setFlowing] = useState(true);
  const [lastSignature, setLastSignature] = useState(signature);
  if (signature !== lastSignature) {
    setLastSignature(signature);
    setFlowing(true);
  }
  useEffect(() => {
    const timer = setTimeout(() => setFlowing(false), 30_000);
    return () => clearTimeout(timer);
  }, [signature]);

  const hasBottom = nodes.some((n) => POS[n.key].row === "bottom");
  const height = hasBottom ? HEIGHT_WITH_BOTTOM : HEIGHT_TOP_ONLY;
  const homeKnown = live.homeW !== null;
  const homeColor = homeKnown && live.homeW! > 0 ? COLOR.home : MUTED;

  return (
    <div className={cn("mx-auto w-full max-w-lg", className)} data-flowing={flowing ? "true" : "false"}>
      <svg viewBox={`0 0 ${W} ${height}`} className="w-full" role="img" aria-label={t("energyFlowAria")} data-energy-flow>
        {/* Lines first, so the nodes sit on top of their ends. */}
        {nodes.map((n) => {
          if (!n.flow) return null;
          const { d, reverse } = link(n.key);
          const active = n.flow.watts > MIN_FLOW_W;
          return (
            <g key={`link-${n.key}`} data-link={n.key}>
              <path d={d} fill="none" stroke={MUTED} strokeOpacity={0.18} strokeWidth={2} />
              {active && (
                <path
                  d={n.flow.towardHome ? d : reverse}
                  fill="none"
                  stroke={n.color}
                  strokeWidth={Math.min(4, 2 + n.flow.watts / 2000)}
                  strokeDasharray="6 5"
                  strokeLinecap="round"
                  className="flow-dash"
                  data-active-link={n.key}
                />
              )}
            </g>
          );
        })}

        {nodes.map((n) => {
          const { x, y, row } = POS[n.key];
          const lit = n.flow !== null && n.flow.watts > MIN_FLOW_W;
          const tone = lit ? n.color : MUTED;
          const Icon = n.icon;
          // Upper row: label, value, sub above the icon; lower row: below it.
          const lines =
            row === "top"
              ? { label: y - R - 52, value: y - R - 28, sub: y - R - 8 }
              : { label: y + R + 22, value: y + R + 46, sub: y + R + 68 };
          return (
            <g key={n.key} data-node={n.key}>
              <circle cx={x} cy={y} r={R} fill={tone} fillOpacity={lit ? 0.16 : 0.07} stroke={tone} strokeOpacity={lit ? 0.6 : 0.3} strokeWidth={1.5} />
              <Icon x={x - 12} y={y - 12} width={24} height={24} color={tone} strokeWidth={1.75} aria-hidden="true" />
              <text x={x} y={lines.label} textAnchor="middle" fontSize={FONT.label} fontWeight={500} fill={MUTED}>
                {n.label}
              </text>
              <text x={x} y={lines.value} textAnchor="middle" fontSize={FONT.value} fontWeight={700} className="font-display tabular-nums" fill={lit ? n.color : "hsl(var(--foreground))"} data-node-value>
                {n.value}
              </text>
              {n.sub && (
                <text x={x} y={lines.sub} textAnchor="middle" fontSize={FONT.sub} className="tabular-nums" fill={MUTED}>
                  {n.sub}
                </text>
              )}
            </g>
          );
        })}

        {/* The house: the hub every line runs to. */}
        <g data-node="home">
          <rect
            x={HUB.x - HUB.w / 2}
            y={HUB.y - HUB.h / 2}
            width={HUB.w}
            height={HUB.h}
            rx={20}
            fill="hsl(var(--card))"
            stroke={homeColor}
            strokeOpacity={homeKnown ? 0.55 : 0.3}
            strokeWidth={1.5}
          />
          <rect x={HUB.x - HUB.w / 2} y={HUB.y - HUB.h / 2} width={HUB.w} height={HUB.h} rx={20} fill={homeColor} fillOpacity={0.1} />
          <Home x={HUB.x - 12} y={HUB.y - HUB.h / 2 + 10} width={24} height={24} color={homeColor} strokeWidth={1.75} aria-hidden="true" />
          <text x={HUB.x} y={HUB.y + 10} textAnchor="middle" fontSize={FONT.label} fontWeight={500} fill={MUTED}>
            {t("nodeHome")}
          </text>
          <text x={HUB.x} y={HUB.y + 34} textAnchor="middle" fontSize={FONT.value} fontWeight={700} className="font-display tabular-nums" fill={homeKnown ? homeColor : "hsl(var(--foreground))"} data-node-value>
            {power(live.homeW)}
          </text>
        </g>
      </svg>
    </div>
  );
}
