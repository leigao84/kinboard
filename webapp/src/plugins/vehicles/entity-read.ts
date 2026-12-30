/**
 * Reading a car's entities from Home Assistant without lying about what they
 * say.
 *
 * A reading carries its own unit, absence is `null` rather than 0, and nothing
 * here converts between unit systems. What the car says is what the dashboard
 * shows. lib/ha/reading.ts has the reasons: what `parseFloat(state)` with a
 * fixed unit label gets wrong.
 */

import { isMissing, type HaEntityLike, type Reading } from "@/lib/ha/reading";

export {
  isMissing,
  readNumber,
  formatReading,
  READING_DIGITS,
  type Reading,
  type HaEntityLike,
} from "@/lib/ha/reading";

/**
 * A state string, lowercased, or `null` when there is no reading.
 *
 * Lowercasing is what makes the comparisons below work across integrations:
 * `tesla_fleet` reports `charging`, `tesla_custom` reports `Charging`, and the
 * Kia/Hyundai integration reports `NOT_CHARGING`.
 */
export function readState(entity: HaEntityLike | undefined): string | null {
  if (!entity || isMissing(entity.state)) return null;
  return entity.state.trim().toLowerCase();
}

/**
 * Is the car charging?
 *
 * Handles the three shapes this arrives in:
 *   - a Tesla enum sensor: starting | charging | stopped | complete |
 *     disconnected | no_power
 *   - a binary_sensor: on | off
 *   - other vendors' free text: "Charging", "NOT_CHARGING", "AC charging",
 *     "Ladevorgang" — matched on the substring, which is why `not_charging`
 *     has to be excluded explicitly rather than by a bare `includes`
 *
 * `power` is the second opinion: a car drawing kilowatts is charging whatever
 * its state entity claims.
 */
export function isCharging(
  state: string | null,
  power?: number | null,
): boolean {
  if (power != null && power > 0) return true;
  if (!state) return false;
  const s = state.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (s === "not_charging" || s === "no_power" || s === "disconnected") return false;
  if (s === "stopped" || s === "complete" || s === "completed") return false;
  return s === "on" || s === "starting" || s.includes("charging") || s.includes("charge");
}

/** Is the car plugged in? Distinct from charging: a full car is still plugged in. */
export function isPluggedIn(state: string | null): boolean {
  if (!state) return false;
  const s = state.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (s === "disconnected" || s === "unplugged" || s === "off") return false;
  return s === "on" || s === "connected" || s === "plugged_in" || isCharging(s);
}

/**
 * Is it locked? `lock.*` says locked/unlocked, a binary_sensor says on/off —
 * and for a lock device class `on` means *unlocked*, which is the sort of
 * inversion worth stating rather than inferring at the call site.
 */
export function isLocked(entity: HaEntityLike | undefined): boolean | null {
  const s = readState(entity);
  if (!s) return null;
  if (s === "locked") return true;
  if (s === "unlocked") return false;
  if (entity?.attributes?.device_class === "lock") return s === "off";
  if (s === "on") return false;
  if (s === "off") return true;
  return null;
}

/**
 * Is it open? Covers `cover.*` (open/closed), binary_sensor (on = open for the
 * door/window/opening device classes) and the odd integration that reports
 * "Open"/"Geöffnet".
 */
export function isOpen(entity: HaEntityLike | undefined): boolean | null {
  const s = readState(entity);
  if (!s) return null;
  if (s === "open" || s === "opening") return true;
  if (s === "closed" || s === "closing") return false;
  if (s === "on") return true;
  if (s === "off") return false;
  return null;
}

/** Is the car awake/online? `asleep` and `offline` are both "not now". */
export function isOnline(state: string | null): boolean | null {
  if (!state) return null;
  const s = state.trim().toLowerCase();
  if (s === "online" || s === "on" || s === "driving" || s === "home") return true;
  if (s === "asleep" || s === "offline" || s === "off" || s === "sleeping") return false;
  return null;
}

/**
 * Tyre pressure, in the unit the household wants to read it in.
 *
 * The driver used to convert psi to bar unconditionally, because the label
 * "bar" was hardcoded next to it. Conversion is a preference, not a fact — a
 * German owner wants bar, a US owner wants psi, and some integrations report
 * kPa — so it is now a per-vehicle setting, defaulting to whatever the sensor
 * itself reports.
 */
export const PRESSURE_UNITS = ["source", "bar", "psi", "kPa"] as const;
export type PressureUnit = (typeof PRESSURE_UNITS)[number];

/** Everything goes through bar; these are the factors from one bar. */
const FROM_BAR: Record<Exclude<PressureUnit, "source">, number> = {
  bar: 1,
  psi: 14.5037738,
  kPa: 100,
};

/** What one of the source unit is worth in bar. Unknown units are left alone. */
function toBar(value: number, unit: string | null): number | null {
  switch (unit?.trim().toLowerCase()) {
    case "bar":
      return value;
    case "psi":
      return value / FROM_BAR.psi;
    case "kpa":
      return value / FROM_BAR.kPa;
    case "mbar":
    case "hpa":
      return value / 1000;
    default:
      return null;
  }
}

/**
 * Convert a pressure reading to `target`, or return it untouched when the
 * target is "source", the units already agree, or the sensor reports something
 * this does not know how to convert — silently showing an unconverted number
 * under a converted label is the bug this replaced.
 */
export function convertPressure(
  reading: Reading | null,
  target: PressureUnit = "source",
): Reading | null {
  if (!reading || target === "source") return reading;
  if (reading.unit && reading.unit.trim().toLowerCase() === target.toLowerCase()) {
    return reading;
  }
  const bar = toBar(reading.value, reading.unit);
  if (bar == null) return reading;
  return { value: bar * FROM_BAR[target], unit: target };
}
