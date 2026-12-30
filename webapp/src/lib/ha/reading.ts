/**
 * Reading Home Assistant entities without lying about what they say.
 *
 * A reading carries its own unit, absence is `null` rather than 0, and
 * nothing here converts between unit systems except the power and energy
 * prefixes (kW to W). What the entity says is what the screen shows.
 *
 * Use this instead of `parseFloat(state)` with a unit label of your own, which
 * is wrong in four ways:
 *
 *   - `parseFloat` on a timestamp sensor returns the year (see charge-eta.ts)
 *   - `parseFloat("unknown")` is NaN; coerced to 0 it renders as "0 km", a
 *     confident wrong number where there is no reading at all
 *   - a fixed label turns a car's `mi` or `°F` into `km` or `°C` without
 *     converting the number
 *   - state comparisons have to ignore case and domain: `=== "charging"`
 *     misses `tesla_custom`'s "Charging" and every binary_sensor's "on"
 *
 * `readEntity` is the shared reader every Home Assistant surface uses.
 * `readNumber` stays for the vehicle drivers, which want the lenient
 * `parseFloat` reading.
 */

export interface HaEntityLike {
  state: string;
  attributes?: {
    device_class?: string;
    unit_of_measurement?: string;
    friendly_name?: string;
  };
}

/** A number and the unit the entity reported it in. */
export interface Reading {
  value: number;
  /** `null` when the entity carries no unit_of_measurement. */
  unit: string | null;
}

/** Home Assistant's ways of saying "no reading". None of them are values. */
const NO_READING = new Set(["unknown", "unavailable", "none", "null", ""]);

/** True when a state string carries no information. */
export function isMissing(state: string | null | undefined): boolean {
  return state == null || NO_READING.has(state.trim().toLowerCase());
}

/**
 * A numeric reading, or `null` when the entity is missing, unavailable or
 * simply not a number.
 *
 * Returning `null` rather than 0 is the point: callers have to decide what to
 * show for "no reading", and a dash is almost always righter than a zero.
 */
export function readNumber(entity: HaEntityLike | undefined): Reading | null {
  if (!entity || isMissing(entity.state)) return null;
  const value = Number.parseFloat(entity.state);
  if (Number.isNaN(value)) return null;
  return { value, unit: entity.attributes?.unit_of_measurement?.trim() || null };
}

/**
 * Render a reading with the unit the entity gave it.
 *
 * `dash` is what "no reading" looks like — an em dash by default, because the
 * alternative that shipped for a year was a zero.
 */
export function formatReading(
  reading: Reading | null,
  options: { digits?: number; dash?: string; locale?: string } = {},
): string {
  const { digits = 0, dash = "—", locale } = options;
  if (!reading) return dash;
  const value = reading.value.toLocaleString(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  // Degrees sit tight against the number (27.6 °C reads worse than 27.6°C);
  // everything else takes a space. Percent is tight for the same reason.
  if (!reading.unit) return value;
  if (reading.unit.startsWith("°") || reading.unit === "%") return `${value}${reading.unit}`;
  return `${value} ${reading.unit}`;
}

/** How many decimals a reading of this kind is worth showing. */
export const READING_DIGITS = {
  distance: 0,
  percent: 0,
  temperature: 1,
  power: 1,
  energy: 2,
  pressure: 1,
  voltage: 0,
  current: 0,
} as const;

export type ReadingKind = "number" | "text" | "unknown" | "unavailable";

/** One entity state, classified. `value` is null for `unknown` and `unavailable`. */
export interface EntityReading {
  kind: ReadingKind;
  value: number | string | null;
  unit: string | null;
  deviceClass: string | null;
  changedAt: string | null;
}

type TimedEntity = HaEntityLike & { last_changed?: string; last_updated?: string };

/**
 * Classify an entity. A missing entity and `unavailable` are both
 * "unavailable" (the device is not there); every other empty-ish state is
 * "unknown" (it is there, it has nothing to say). A finite number is a
 * number, strictly: "12 kWh" in a state is text, not 12.
 */
export function readEntity(entity: TimedEntity | undefined): EntityReading {
  if (!entity) {
    return { kind: "unavailable", value: null, unit: null, deviceClass: null, changedAt: null };
  }
  const unit = entity.attributes?.unit_of_measurement?.trim() || null;
  const deviceClass = entity.attributes?.device_class ?? null;
  const changedAt = entity.last_changed ?? entity.last_updated ?? null;
  const base = { unit, deviceClass, changedAt };
  const raw = entity.state.trim();
  if (raw.toLowerCase() === "unavailable") return { kind: "unavailable", value: null, ...base };
  if (isMissing(raw)) return { kind: "unknown", value: null, ...base };
  const n = Number(raw);
  if (Number.isFinite(n)) return { kind: "number", value: n, ...base };
  return { kind: "text", value: entity.state, ...base };
}

const POWER_TO_W: Record<string, number> = { w: 1, kw: 1000, mw: 1_000_000 };
const ENERGY_TO_WH: Record<string, number> = { wh: 1, kwh: 1000, mwh: 1_000_000 };

/** A power reading in W or an energy reading in Wh; anything else is null. */
export function toBaseUnit(r: EntityReading): { value: number; unit: "W" | "Wh" } | null {
  if (r.kind !== "number" || typeof r.value !== "number" || !r.unit) return null;
  const u = r.unit.toLowerCase();
  if (u in POWER_TO_W) return { value: r.value * POWER_TO_W[u], unit: "W" };
  if (u in ENERGY_TO_WH) return { value: r.value * ENERGY_TO_WH[u], unit: "Wh" };
  return null;
}

/**
 * Decimals worth showing for a device class and unit. With no class to go on,
 * a whole number shows whole and anything else gets one decimal.
 */
export function digitsFor(
  deviceClass: string | null,
  unit: string | null,
  value?: number,
): number {
  switch (deviceClass) {
    case "temperature":
      return READING_DIGITS.temperature;
    case "humidity":
    case "battery":
      return 0;
    case "power":
      return unit?.toLowerCase() === "w" ? 0 : READING_DIGITS.power;
    case "energy":
      return READING_DIGITS.energy;
    case "pressure":
      return READING_DIGITS.pressure;
    case "monetary":
      return 2;
    default:
      return value !== undefined && Number.isInteger(value) ? 0 : 1;
  }
}

/** Render a reading for people: a dash for no reading, power from 1000 W as kW. */
export function formatEntityReading(
  r: EntityReading,
  opts: { locale: string; digits?: number; dash?: string },
): string {
  const { locale, dash = "—" } = opts;
  if (r.kind === "unknown" || r.kind === "unavailable") return dash;
  if (r.kind === "text") return String(r.value);
  let value = r.value as number;
  let unit = r.unit;
  let deviceClass = r.deviceClass;
  if (unit?.toLowerCase() === "w" && Math.abs(value) >= 1000) {
    value /= 1000;
    unit = "kW";
    deviceClass = "power";
  }
  return formatReading(
    { value, unit },
    { locale, dash, digits: opts.digits ?? digitsFor(deviceClass, unit, value) },
  );
}
