import type { SafetyAlert } from "@/hooks/use-safety-alerts";

/**
 * The "all clear" after a smoke, leak, gas or CO alarm (the safety banner,
 * components/home-assistant/safety-banner.tsx): when the last detector going
 * off stops, a calm strip takes the red banner's place for two minutes and
 * says which ones stopped and when, so a family coming back to the board
 * learns it is over rather than finding the red simply gone.
 *
 * Pure: the hook (useSafetyAllClear, hooks/use-safety-alerts.ts) feeds it
 * every answer of the family's poll and keeps the result in memory only, so a
 * page reload has no all clear.
 *
 * The one rule that matters: only a confirmed answer in which the sensor
 * reads `off` clears it, and a burglar alarm only by reading `disarmed`: one
 * that stopped its siren and armed itself again has not been seen to by
 * anybody. A failed poll or a refused token (the banner's "not
 * confirmed") changes nothing; a sensor that went unavailable, unknown or
 * missing is not cleared, and an alarm with one such sensor in it ends
 * without an all clear at all. The banner switched off or Home Assistant
 * disconnected ends it silently too.
 */

/** How long the all clear stays up. */
export const ALL_CLEAR_MS = 120_000;
/** Up to this many cleared detectors get a line each; more are counted. */
export const ALL_CLEAR_MAX_LINES = 2;

/** A detector that stopped during the alarm. */
export interface ClearedSensor {
  entityId: string;
  name: string;
  deviceClass: SafetyAlert["deviceClass"];
  room?: string;
  /** When it went off (Home Assistant's last_changed, else when the poll saw it). */
  at: string;
}

export interface AllClear {
  /** In the order they stopped. */
  sensors: ClearedSensor[];
  /** Epoch ms after which it is no longer shown. */
  until: number;
}

export interface SafetyTracker {
  /** The alerts of the last confirmed answer: the alarm under way. */
  live: SafetyAlert[];
  /** Detectors confirmed off since the alarm began. */
  cleared: ClearedSensor[];
  /** A detector of this alarm left without being confirmed off. */
  unconfirmed: boolean;
  allClear: AllClear | null;
}

export interface SafetyObservation {
  alerts: SafetyAlert[];
  /** A successful answer from Home Assistant, not the last one known. */
  confirmed: boolean;
  /** An entity as that answer has it. */
  stateOf: (entityId: string) => { state: string; last_changed?: string } | undefined;
  now: number;
}

export const NO_TRACKER: SafetyTracker = { live: [], cleared: [], unconfirmed: false, allClear: null };

const sameAlerts = (a: SafetyAlert[], b: SafetyAlert[]) =>
  a.length === b.length &&
  a.every((x, i) => {
    const y = b[i];
    return x.entityId === y.entityId && x.name === y.name && x.room === y.room && x.deviceClass === y.deviceClass;
  });

/** The tracker after one answer of the family's poll. Returns `t` itself when nothing changed. */
export function observeSafety(t: SafetyTracker, o: SafetyObservation): SafetyTracker {
  if (!o.confirmed) {
    // Not confirmed: the alerts are the last ones known (stale) — nothing
    // changes. With none at all, the banner was switched off or Home
    // Assistant disconnected: the alarm ends without an all clear.
    if (o.alerts.length > 0 || t.live.length === 0) return t;
    return { ...NO_TRACKER, allClear: t.allClear };
  }

  if (t.live.length === 0 && o.alerts.length === 0) return t;

  const going = new Set(o.alerts.map((a) => a.entityId));
  let cleared = t.cleared.filter((c) => !going.has(c.entityId));
  let unconfirmed = t.unconfirmed;
  for (const was of t.live) {
    if (going.has(was.entityId)) continue;
    const reading = o.stateOf(was.entityId);
    if (reading?.state !== (was.deviceClass === "burglar" ? "disarmed" : "off")) {
      unconfirmed = true;
      continue;
    }
    const at = reading.last_changed && !Number.isNaN(Date.parse(reading.last_changed))
      ? reading.last_changed
      : new Date(o.now).toISOString();
    cleared = cleared.filter((c) => c.entityId !== was.entityId);
    cleared.push({
      entityId: was.entityId,
      name: was.name,
      deviceClass: was.deviceClass,
      ...(was.room ? { room: was.room } : {}),
      at,
    });
  }

  if (o.alerts.length > 0) {
    // Still going (or going again): the red banner, no all clear.
    if (
      t.allClear === null &&
      unconfirmed === t.unconfirmed &&
      cleared.length === t.cleared.length &&
      cleared.every((c, i) => c === t.cleared[i]) &&
      sameAlerts(o.alerts, t.live)
    ) {
      return t;
    }
    return { live: o.alerts, cleared, unconfirmed, allClear: null };
  }

  // The last one stopped.
  const sensors = [...cleared].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return {
    ...NO_TRACKER,
    allClear: !unconfirmed && sensors.length > 0 ? { sensors, until: o.now + ALL_CLEAR_MS } : null,
  };
}

/** The all clear to show at `now`, if any. */
export function shownAllClear(t: SafetyTracker, now: number): AllClear | null {
  return t.allClear && now < t.allClear.until ? t.allClear : null;
}

/** Tapped away, or its two minutes are up. */
export function dismissAllClear(t: SafetyTracker): SafetyTracker {
  return t.allClear ? { ...t, allClear: null } : t;
}
