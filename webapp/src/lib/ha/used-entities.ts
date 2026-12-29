/**
 * The Home Assistant entities a family's screens actually show, so the
 * screens' poll (`/api/homeassistant/family-states`) answers those and not
 * every entity of the house.
 *
 * The sources, each the same list a screen asks Home Assistant for:
 *
 * - The catalogue: `catalogue_items` rows of kind `ha_entity` (room screen,
 *   Home menu, the lights button; lib/home/catalogue.ts).
 * - The cars: every `vehicles` row's config, by the readings key list
 *   (`vehicleEntityIds`, plugins/vehicles/readings.ts), plus the generic
 *   driver's legacy `range` key. Both drivers, the dashboard card and the
 *   designed Home's and screensaver's vehicles widgets read these.
 * - The media players: each `media_players` row's `config.entity_id`
 *   (hooks/use-media-player-state.ts; the designed Home's media widget).
 * - The `home_assistant` setting:
 *   - `energy_config`, by `energySensorIds` (lib/integration-energy.ts): the
 *     energy dashboard and the screensaver's energy widget. Its
 *     `power_chart_entities` / `energy_chart_entities` are included too: they
 *     name entities, and whether a chart ever shows their current state could
 *     not be told for certain — an extra entity costs bytes, a missing one a
 *     blank.
 *   - `tesla_config`, the legacy single-car config the screensaver's Tesla
 *     line still reads (hooks/use-screensaver-data.ts).
 * - The safety sensors: every smoke, leak, gas and CO binary sensor in the
 *   snapshot (`isSafetySensor`, lib/ha/domains.ts), catalogue or not, for the
 *   live banner on every screen (hooks/use-safety-alerts.ts) — unless the
 *   family switched it off (`ha_safety_alerts`, on when absent). Taken from
 *   the snapshot the caller passes as `states`, on every call: only the
 *   switch is kept with the set, so a detector added in Home Assistant is
 *   answered at its next poll.
 * - The burglar alarms (`alarm_control_panel`), the same way, for the same
 *   banner, under a switch of their own (`ha_burglar_alerts`).
 *
 * Not the legacy dashboards (`dashboards[].cards[]`, the older
 * `dashboard_cards`): migration 010 made every card a catalogue row, and no
 * screen reads a card's state any more — the Home menu
 * (components/floating-lights-fab.tsx) reads the catalogue alone.
 *
 * The designed Home's boxes and the designed screensaver's widgets
 * (`layouts.home` / `layouts.screensaver`, lib/layouts/types.ts) name no
 * entities themselves: their options carry a person or an alignment only. The
 * widgets among them that show Home Assistant (vehicles, energy, media) read
 * the sources above.
 *
 * Kept per family for SNAPSHOT_MAX_AGE_MS on `globalThis`, like the snapshot,
 * and dropped by `invalidateUsedEntities` when a route writes a source (the
 * safety switch included).
 */

import { createAdminClient } from "@/lib/db/server";
import { ENTITY_ID } from "@/lib/home/policy";
import { SNAPSHOT_MAX_AGE_MS } from "@/lib/ha/snapshot";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { isBurglarAlarm, isSafetySensor, safetyAlertsOn } from "@/lib/ha/domains";
import { energySensorIds, type EnergySensorConfig } from "@/lib/integration-energy";
import { VEHICLE_ENTITY_KEYS, vehicleEntityIds, type VehicleEntityConfig } from "@/plugins/vehicles/readings";

/** The rows the sources are read from; `settings` comes separately. */
export interface UsedEntityRows {
  catalogue: unknown[];
  vehicles: unknown[];
  mediaPlayers: unknown[];
  /** The `ha_safety_alerts` setting's value; absent when none is saved (= on). */
  safetyAlerts?: unknown;
  /** The same for `ha_burglar_alerts`. */
  burglarAlerts?: unknown;
}

/** What the safety source needs of a snapshot's state. */
type SnapshotState = { entity_id: string; attributes?: Record<string, unknown> };

export interface UsedEntityDeps {
  /** The family's rows; the server reads them from the database. */
  query?: (familyId: string) => Promise<UsedEntityRows>;
  /**
   * The family's `home_assistant` setting when the caller already has it
   * (the route has loaded it to reach Home Assistant). `null` = none;
   * absent = read here.
   */
  settings?: unknown;
  /**
   * The family's snapshot (`getSnapshot(...).states`), for the safety
   * sensors. Read on every call, never kept; without it the set holds the
   * other sources only.
   */
  states?: readonly SnapshotState[];
  now?: () => number;
}

/** Large enough for any household; bounds one read. */
const MAX_ROWS = 1000;
const MAX_ENTITY_ID = 255;

export class UsedEntitiesUnavailable extends Error {
  constructor() {
    super("the family's used entities could not be read");
    this.name = "UsedEntitiesUnavailable";
  }
}

export interface UsedEntityBase {
  ids: Set<string>;
  /** The family's safety switch, as read with the rows. */
  safety: boolean;
  /** The switch for the burglar alarm. */
  burglar: boolean;
}

interface Entry {
  base?: UsedEntityBase;
  at?: number;
  inflight?: Promise<UsedEntityBase>;
}

const g = globalThis as { __tiedenwerkHaUsedEntities?: Map<string, Entry> };
const cache: Map<string, Entry> = (g.__tiedenwerkHaUsedEntities ??= new Map());

/** Drop the family's used set; the next poll reads the sources again. */
export function invalidateUsedEntities(familyId: string): void {
  cache.delete(familyId);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function add(ids: Set<string>, id: unknown): void {
  if (typeof id === "string" && id.length <= MAX_ENTITY_ID && ENTITY_ID.test(id)) ids.add(id);
}

async function readRows(familyId: string): Promise<UsedEntityRows> {
  const db = createAdminClient();
  const [catalogue, vehicles, mediaPlayers, safety, burglar] = await Promise.all([
    db.from("catalogue_items").select("family_id, kind, entity_id").eq("family_id", familyId).eq("kind", "ha_entity").limit(MAX_ROWS),
    db.from("vehicles").select("config").eq("family_id", familyId).limit(MAX_ROWS),
    db.from("media_players").select("config").eq("family_id", familyId).limit(MAX_ROWS),
    db.from("settings").select("value").eq("family_id", familyId).eq("key", SETTINGS_KEYS.haSafetyAlerts).maybeSingle(),
    db.from("settings").select("value").eq("family_id", familyId).eq("key", SETTINGS_KEYS.haBurglarAlerts).maybeSingle(),
  ]);
  if (catalogue.error || vehicles.error || mediaPlayers.error || safety.error || burglar.error) throw new UsedEntitiesUnavailable();
  const safetyRow = safety.data as { value?: unknown } | null;
  const burglarRow = burglar.data as { value?: unknown } | null;
  return {
    catalogue: catalogue.data ?? [],
    vehicles: vehicles.data ?? [],
    mediaPlayers: mediaPlayers.data ?? [],
    ...(safetyRow ? { safetyAlerts: safetyRow.value } : {}),
    ...(burglarRow ? { burglarAlerts: burglarRow.value } : {}),
  };
}

async function readSettings(familyId: string): Promise<unknown> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("settings")
    .select("value")
    .eq("family_id", familyId)
    .eq("key", SETTINGS_KEYS.homeAssistant)
    .maybeSingle();
  if (error) throw new UsedEntitiesUnavailable();
  return (data as { value?: unknown } | null)?.value ?? null;
}

/** Every key a car's config can name an entity under: the readings keys and the generic driver's legacy `range`. */
function carIds(ids: Set<string>, config: unknown): void {
  if (!isObject(config)) return;
  const slots: Record<string, unknown> = {};
  for (const key of VEHICLE_ENTITY_KEYS) slots[key] = config[key];
  for (const id of vehicleEntityIds(slots as VehicleEntityConfig)) add(ids, id);
  add(ids, config.range);
}

/** Rows and setting → the set. Pure; the family is re-checked on catalogue rows as the query filters on it. */
export function collectUsedEntityIds(familyId: string, rows: UsedEntityRows, settings: unknown): Set<string> {
  const ids = new Set<string>();

  for (const row of rows.catalogue) {
    if (isObject(row) && row.family_id === familyId && row.kind === "ha_entity") add(ids, row.entity_id);
  }
  for (const row of rows.vehicles) {
    if (isObject(row)) carIds(ids, row.config);
  }
  for (const row of rows.mediaPlayers) {
    if (isObject(row) && isObject(row.config)) add(ids, row.config.entity_id);
  }

  if (isObject(settings)) {
    const energy = settings.energy_config;
    if (isObject(energy)) {
      for (const id of energySensorIds(energy as EnergySensorConfig).values()) add(ids, id);
      for (const list of [energy.power_chart_entities, energy.energy_chart_entities]) {
        if (!Array.isArray(list)) continue;
        for (const item of list) if (isObject(item)) add(ids, item.entity_id);
      }
    }
    carIds(ids, settings.tesla_config);
  }

  return ids;
}

/** Whether the family's screens show this entity: one they use, or an alarm of a banner that is on. */
export function isShown(base: UsedEntityBase, state: SnapshotState): boolean {
  return base.ids.has(state.entity_id) || (base.safety && isSafetySensor(state)) || (base.burglar && isBurglarAlarm(state));
}

/** The base set, and the snapshot's safety sensors and burglar alarms, each when the family has its banner on. */
export function withSafety(base: UsedEntityBase, states: readonly SnapshotState[] | undefined): Set<string> {
  if (!(base.safety || base.burglar) || !states) return base.ids;
  let ids: Set<string> | null = null;
  for (const state of states) {
    if (base.ids.has(state.entity_id)) continue;
    if (!isShown(base, state)) continue;
    // A copy, made only when there is something to add: the cached set is shared.
    ids ??= new Set(base.ids);
    add(ids, state.entity_id);
  }
  return ids ?? base.ids;
}

/**
 * The entity ids this family's screens use, at most SNAPSHOT_MAX_AGE_MS old,
 * plus the safety sensors of `deps.states`. Throws `UsedEntitiesUnavailable`
 * when the database cannot be read; a failure is not kept.
 */
export async function usedEntityIds(familyId: string, deps: UsedEntityDeps = {}): Promise<Set<string>> {
  return withSafety(await usedEntityBase(familyId, deps), deps.states);
}

/**
 * The cached part alone (the sources and the safety switch), for a caller
 * that reads the snapshot at the same time and adds its safety sensors with
 * `withSafety` afterwards. Single-flight and cached as usedEntityIds is.
 */
export async function usedEntityBase(familyId: string, deps: UsedEntityDeps = {}): Promise<UsedEntityBase> {
  const now = deps.now ?? Date.now;
  let entry = cache.get(familyId);
  if (entry?.base && entry.at !== undefined && now() - entry.at < SNAPSHOT_MAX_AGE_MS) return entry.base;
  if (entry?.inflight) return entry.inflight;

  if (!entry) {
    entry = {};
    cache.set(familyId, entry);
  }
  const current = entry;
  const query = deps.query ?? readRows;
  const inflight = (async () => {
    try {
      const at = now();
      const [rows, settings] = await Promise.all([
        query(familyId),
        "settings" in deps ? Promise.resolve(deps.settings) : readSettings(familyId),
      ]);
      const base: UsedEntityBase = {
        ids: collectUsedEntityIds(familyId, rows, settings),
        safety: safetyAlertsOn(rows.safetyAlerts),
        burglar: safetyAlertsOn(rows.burglarAlerts),
      };
      // Written to this entry only: if it was invalidated meanwhile, the
      // result goes nowhere and the next caller reads again.
      current.base = base;
      current.at = at;
      return base;
    } finally {
      current.inflight = undefined;
    }
  })();
  current.inflight = inflight;
  return inflight;
}
