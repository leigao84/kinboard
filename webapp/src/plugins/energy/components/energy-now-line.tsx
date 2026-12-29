"use client";

import { formatPercent } from "@/lib/format-percent";
import { useTranslations } from "next-intl";
import { formatReading } from "@/lib/ha/reading";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { energyNowParts, type EnergyNowPart, type LiveEnergy } from "@/plugins/energy/model";
import { cn } from "@/lib/utils";
import { SteadyText } from "@/components/steady-text";

/** Watts as a person reads them: whole watts below 1 kW, then kW (and MW) with one decimal. */
export function formatPowerW(watts: number, locale: string): string {
  const abs = Math.abs(watts);
  if (abs >= 1_000_000) return formatReading({ value: watts / 1_000_000, unit: "MW" }, { digits: 1, locale });
  if (abs >= 1000) return formatReading({ value: watts / 1000, unit: "kW" }, { digits: 1, locale });
  return formatReading({ value: Math.round(watts), unit: "W" }, { digits: 0, locale });
}

// One style for the line, the flow, the tiles and the cars line (lib/format-percent.ts).
export { formatPercent };

type T = ReturnType<typeof useTranslations<"energy.now">>;

/** One part of the line, as text. */
export function nowPartText(part: EnergyNowPart, t: T, locale: string): string {
  const power = part.valueW !== undefined ? formatPowerW(part.valueW, locale) : null;
  switch (part.key) {
    case "solar":
      return t("solar", { power: power ?? "—" });
    case "home":
      return t("home", { power: power ?? "—" });
    case "grid":
      if (part.direction === "import") return t("importing", { power: power ?? "—" });
      if (part.direction === "export") return t("exporting", { power: power ?? "—" });
      return t("grid", { power: power ?? "—" });
    case "battery": {
      const bits: string[] = [];
      if (part.socPct !== undefined) bits.push(formatPercent(part.socPct, locale));
      if (part.direction === "charge" && power) bits.push(t("batteryCharging", { power }));
      else if (part.direction === "discharge" && power) bits.push(t("batteryDischarging", { power }));
      else if (part.socPct === undefined && power) bits.push(power);
      return t("battery", { detail: bits.join(", ") });
    }
  }
}

/** The widest a house's power gets on screen ("88.8 kW"), unless it is wider than that right now. */
export const widestPowerW = (watts: number | null | undefined) => (Math.abs(watts ?? 0) >= 100_000 ? Math.abs(watts ?? 0) : 88_800);

/** Every way a part can read, at its widest: importing and exporting, charging and discharging. */
function widestTexts(part: EnergyNowPart, t: T, locale: string): string[] {
  const widest: EnergyNowPart = {
    ...part,
    ...(part.valueW !== undefined && { valueW: widestPowerW(part.valueW) }),
    ...(part.socPct !== undefined && { socPct: 100 }),
  };
  const directions = part.valueW === undefined ? [undefined] : part.key === "grid" ? (["import", "export"] as const) : part.key === "battery" ? (["charge", "discharge"] as const) : [undefined];
  return directions.map((direction) => nowPartText({ ...widest, direction }, t, locale));
}

/**
 * What the house is doing right now, in one line: "Solar 3.2 kW · Home
 * 1.1 kW · Battery 64 % · Exporting 1.4 kW". Only what is known: a sensor
 * without a reading drops out of the line rather than reading 0. The energy
 * page puts it above the flow; the Home menu and the dashboard card use
 * `compact`; a designed Home's box uses `box`, the box's own text role, so
 * it scales with the box's text size.
 *
 * `steady` keeps the room the line needs at its widest, so what is around it
 * does not move, and a box is not fitted anew, when the grid turns from
 * import to export or 950 W become 1.1 kW.
 */
export function EnergyNowLine({ live, size, steady, className }: { live: LiveEnergy; size: "page" | "compact" | "box"; steady?: boolean; className?: string }) {
  const t = useTranslations("energy.now");
  const locale = useIntlLocale();
  const parts = energyNowParts(live);
  if (parts.length === 0) return null;
  const text = cn("tabular-nums", size === "page" ? "text-lg font-medium leading-relaxed sm:text-xl" : size === "box" ? "home-body" : "text-sm");
  const line = (
    <p data-energy-now data-size={size} className={cn(text, !steady && className)}>
      {parts.map((part, i) => (
        <span key={part.key}>
          {i > 0 && (
            <span aria-hidden="true" className="text-muted-foreground">
              {" · "}
            </span>
          )}
          <span data-now-part={part.key} className="whitespace-nowrap">
            {nowPartText(part, t, locale)}
          </span>
        </span>
      ))}
    </p>
  );
  if (!steady) return line;
  return (
    <div className={cn("grid grid-cols-1 [&>*]:[grid-area:1/1]", className)}>
      {/* The same line at its widest: it breaks where the real one can, so the real one never needs more rows. */}
      <p aria-hidden="true" className={cn(text, "invisible")}>
        {parts.map((part, i) => (
          <span key={part.key}>
            {i > 0 && " · "}
            <SteadyText widest={widestTexts(part, t, locale)} />
          </span>
        ))}
      </p>
      {line}
    </div>
  );
}
