/**
 * Home Assistant's `subscribe_entities` messages, applied to a map of states.
 *
 * The first event carries every entity (`a`); after that only what changed
 * (`c`: the new values under "+", removed attributes under "-") and what is
 * gone (`r`). Times are seconds since 1970 with a fraction; `lu` is left out
 * when it equals `lc`.
 *
 * A state in the map is never changed, only replaced: readers hold on to the
 * objects (lib/ha/snapshot.ts hands them out).
 */

import type { HaState } from "@/lib/home/ha-client";

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * A time as `GET /api/states` writes it ("2026-12-29T10:00:00.123456+00:00"),
 * so that the same moment reads the same whichever way it came: the tiles
 * compare `last_changed` to tell a device that moved from one that did not.
 */
export function haTimestamp(seconds: unknown): string | undefined {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return undefined;
  let whole = Math.floor(seconds);
  let micros = Math.round((seconds - whole) * 1e6);
  if (micros === 1e6) {
    whole += 1;
    micros = 0;
  }
  const at = new Date(whole * 1000);
  if (Number.isNaN(at.getTime())) return undefined;
  return `${at.toISOString().slice(0, 19)}${micros ? `.${String(micros).padStart(6, "0")}` : ""}+00:00`;
}

function added(entityId: string, value: unknown): HaState | null {
  if (!isObject(value) || typeof value.s !== "string") return null;
  const state: HaState = { entity_id: entityId, state: value.s, attributes: isObject(value.a) ? value.a : {} };
  const changed = haTimestamp(value.lc);
  const updated = haTimestamp(value.lu) ?? changed;
  if (changed) state.last_changed = changed;
  if (updated) state.last_updated = updated;
  return state;
}

function changedState(before: HaState, diff: unknown): HaState {
  if (!isObject(diff)) return before;
  const plus = isObject(diff["+"]) ? diff["+"] : {};
  const minus = isObject(diff["-"]) ? diff["-"] : {};
  const next: HaState = { ...before };
  if (typeof plus.s === "string") next.state = plus.s;
  const gone = Array.isArray(minus.a) ? minus.a : [];
  if (isObject(plus.a) || gone.length > 0) {
    const attributes = { ...before.attributes, ...(isObject(plus.a) ? plus.a : {}) };
    for (const key of gone) if (typeof key === "string") delete attributes[key];
    next.attributes = attributes;
  }
  const changed = haTimestamp(plus.lc);
  const updated = haTimestamp(plus.lu) ?? changed;
  if (changed) next.last_changed = changed;
  if (updated) next.last_updated = updated;
  return next;
}

/** Applies one event and returns the ids it touched. */
export function applyEntityEvent(states: Map<string, HaState>, event: unknown): string[] {
  if (!isObject(event)) return [];
  const touched: string[] = [];
  if (isObject(event.a)) {
    for (const [id, value] of Object.entries(event.a)) {
      const state = added(id, value);
      if (!state) continue;
      states.set(id, state);
      touched.push(id);
    }
  }
  if (isObject(event.c)) {
    for (const [id, diff] of Object.entries(event.c)) {
      const before = states.get(id);
      if (!before) continue;
      states.set(id, changedState(before, diff));
      touched.push(id);
    }
  }
  if (Array.isArray(event.r)) {
    for (const id of event.r) if (typeof id === "string" && states.delete(id)) touched.push(id);
  }
  return touched;
}
