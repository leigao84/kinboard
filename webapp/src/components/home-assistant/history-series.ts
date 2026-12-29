import type { EntityHistory } from "@/types/home-assistant";

/**
 * What the history charts draw, worked out from Home Assistant's readings
 * without a chart: one row per time slot, one number per line. Power is the
 * reading itself, energy the growth of a counter since the period began.
 */

export type HistoryPeriod = "today" | "week" | "month" | "year";

export interface ChartLine {
  entityId: string;
  label: string;
  color: string;
  showArea?: boolean;
  dashed?: boolean; // render as a dashed stroke with no fill (e.g. consumption over generation)
  // For calculated values (power only): specify formula components
  calculated?: {
    type: "grid_import"; // Netzbezug = home_consumption - solar + battery
    homeConsumption: string; // entity_id for smart meter
    solar: string; // entity_id for solar power
    battery: string; // entity_id for battery power (positive = charge, negative = discharge)
  };
}

/** One slot of the chart: its start, and each line's value under its entity id. */
export type HistoryRow = Record<string, number>;

const MINUTE = 60 * 1000;
const POWER_SLOT: Record<HistoryPeriod, number> = { today: 5 * MINUTE, week: 30 * MINUTE, month: 60 * MINUTE, year: 360 * MINUTE };
const ENERGY_SLOT: Record<HistoryPeriod, number> = { today: 15 * MINUTE, week: 60 * MINUTE, month: 180 * MINUTE, year: 720 * MINUTE };

/**
 * One row per slot in which any of `ids` has a reading. `value` gets the
 * entity's readings inside the slot, the latest one up to its end (so a
 * sensor that reported nothing keeps its last value) and its very first one.
 */
function rowsBySlot(
  histories: EntityHistory[],
  ids: Set<string>,
  slot: number,
  value: (id: string, inSlot: number[], latest: number, first: number) => number,
): HistoryRow[] {
  const readings = new Map<string, Array<{ timestamp: number; state: number }>>();
  const slots = new Set<number>();
  for (const { entity_id, history } of histories) {
    if (!ids.has(entity_id)) continue;
    const sorted = history
      .map((point) => ({ timestamp: new Date(point.timestamp).getTime(), state: point.state }))
      .sort((a, b) => a.timestamp - b.timestamp);
    readings.set(entity_id, sorted);
    for (const point of sorted) slots.add(Math.floor(point.timestamp / slot) * slot);
  }

  const next = new Map<string, number>();
  return Array.from(slots).sort((a, b) => a - b).map((timestamp) => {
    const row: HistoryRow = { timestamp };
    for (const id of ids) {
      const sorted = readings.get(id);
      if (!sorted) continue;
      let i = next.get(id) ?? 0;
      const from = i;
      while (i < sorted.length && sorted[i].timestamp < timestamp + slot) i++;
      next.set(id, i);
      // Nothing yet: the line starts later.
      if (i > 0) row[id] = value(id, sorted.slice(from, i).map((p) => p.state), sorted[i - 1].state, sorted[0].state);
    }
    return row;
  });
}

/**
 * Power over time. `invertIds` are the sensors that count the other way
 * (EnergyConfig.invert): their readings are flipped before anything else uses
 * them. A slot with several readings shows their average, or the highest one.
 */
export function powerSeries(
  histories: EntityHistory[],
  lines: ChartLine[],
  period: HistoryPeriod,
  { aggregation = "avg", invertIds = [] }: { aggregation?: "avg" | "max"; invertIds?: readonly string[] } = {},
): HistoryRow[] {
  const flipped = new Set(invertIds);
  const ids = new Set(lines.flatMap(({ entityId, calculated }) =>
    calculated ? [calculated.homeConsumption, calculated.solar, calculated.battery] : [entityId]));

  const rows = rowsBySlot(histories, ids, POWER_SLOT[period], (id, inSlot, latest) => {
    const sign = flipped.has(id) ? -1 : 1;
    if (inSlot.length === 0) return sign * latest;
    const signed = inSlot.map((state) => sign * state);
    return aggregation === "max" ? Math.max(...signed) : signed.reduce((a, b) => a + b, 0) / signed.length;
  });

  for (const row of rows) {
    for (const { entityId, calculated } of lines) {
      if (calculated?.type !== "grid_import") continue;
      // battery positive = charging (takes power, increases grid import)
      // battery negative = discharging (gives power, decreases grid import)
      const gridImport = (row[calculated.homeConsumption] ?? 0) - (row[calculated.solar] ?? 0) + (row[calculated.battery] ?? 0);
      // Only positive values: there is no negative grid import.
      row[entityId] = Math.max(0, gridImport);
    }
  }
  return rows;
}

/** Energy since the period began: each counter minus its first reading, never below 0. */
export function energySeries(histories: EntityHistory[], lines: ChartLine[], period: HistoryPeriod): HistoryRow[] {
  return rowsBySlot(histories, new Set(lines.map((l) => l.entityId)), ENERGY_SLOT[period],
    (_id, _inSlot, latest, first) => (latest > first ? latest - first : 0));
}

/** The largest value in the rows (of `ids`, when given), without its sign: what the y-axis has to fit. */
export function widestValue(rows: Array<Record<string, number | null>>, ids?: readonly string[]): number {
  let widest = 0;
  for (const row of rows) {
    for (const key of ids ?? Object.keys(row)) {
      const value = row[key];
      if (key !== "timestamp" && typeof value === "number" && Number.isFinite(value)) widest = Math.max(widest, Math.abs(value));
    }
  }
  return widest;
}
