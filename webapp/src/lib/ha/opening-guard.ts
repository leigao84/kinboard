/**
 * "Opening needs the PIN" (Settings → Home Assistant): with the family's switch
 * on, a screen's call that opens the house needs the settings PIN with it.
 *
 * Asked in the one route every screen's command goes through
 * (app/api/homeassistant/services/route.ts), so the room page, the Home menu,
 * a detail sheet, a favourite and a scene are all covered. The PIN is asked
 * for each time: a settings unlock still running on a wall screen does not
 * open the door for whoever stands in front of it.
 *
 * An assistant does not come this way. What it may open waits for the PIN on
 * a screen already, setting or not (lib/home/policy.ts), unless the family
 * chose to trust it.
 *
 * A scene, a script and an automation are looked into. One that opens
 * something, or that cannot be looked into, asks, and so does a step that
 * itself hands a lock, an alarm or a gate to another integration's service,
 * unless it only arms the alarm. Not covered, because Home Assistant does not
 * say what they do: a switch or a button that happens to drive a door, a step
 * that opens by another way and names none of these itself (a shell or REST
 * command, MQTT, an event, an ID in a variable or a template), and a scene
 * that belongs to a device of its own (a Hue bridge's scenes are the usual
 * case).
 */

import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/server";
import { haWebSocketCommand } from "@/lib/ha-websocket";
import { haFetch, haUrl, readJsonAtMost, type HaState } from "@/lib/home/ha-client";
import { getSnapshot } from "@/lib/ha/snapshot";
import { SCREEN_SERVICES } from "@/lib/ha/allowed-services";
import { isHarmlessCover, opensSomething, runsOf, type OpeningCall } from "@/lib/ha/opening";
import type { SessionContext } from "@/lib/session";
import { familyHasPin, requirePin } from "@/lib/settings-pin";
import { SETTINGS_KEYS } from "@/lib/settings-keys";

/** A script of a script of a script: past this it counts as not looked into. */
const MAX_DEPTH = 4;
const MAX_LOOKUPS = 20;
const LOOKUP_TIMEOUT_MS = 4_000;
const MAX_CONFIG_BYTES = 512 * 1024;

export interface OpeningDeps {
  /** The family's switch. Throws when it cannot be read. */
  switchedOn: (familyId: string) => Promise<boolean>;
  hasPin: (familyId: string) => Promise<boolean>;
  states: (familyId: string) => Promise<HaState[]>;
  /** What is in a scene, a script or an automation; null when it cannot be asked, or Home Assistant does not say. */
  contents: (connection: Connection | null, entity: HaState) => Promise<unknown>;
}

export interface Connection {
  base: URL;
  token: string;
}

async function switchedOn(familyId: string): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from("settings")
    .select("value")
    .eq("family_id", familyId)
    .eq("key", SETTINGS_KEYS.haPinToOpen)
    .maybeSingle();
  if (error) throw new Error("the PIN setting could not be read");
  return data?.value === true;
}

async function contents(connection: Connection | null, entity: HaState): Promise<unknown> {
  if (!connection) return null;
  const { base, token } = connection;
  const domain = entity.entity_id.split(".")[0];
  if (domain === "scene") {
    const id = entity.attributes.id;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null;
    const response = await haFetch(haUrl(base, `/api/config/scene/config/${encodeURIComponent(id)}`), token);
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    return readJsonAtMost(response, MAX_CONFIG_BYTES);
  }
  const answer = await haWebSocketCommand<{ config?: unknown } | null>(
    base.toString(),
    token,
    { type: `${domain}/config`, entity_id: entity.entity_id },
    LOOKUP_TIMEOUT_MS,
  );
  return answer?.config ?? null;
}

const live: OpeningDeps = {
  switchedOn,
  hasPin: (familyId) => familyHasPin(familyId),
  states: async (familyId) => (await getSnapshot(familyId)).states,
  contents,
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isMissing = (v: unknown) => v === undefined || v === null;
/** What is beside a script's steps, not among them: an event's own "action" field is no step. */
const NOT_STEPS: ReadonlySet<string> = new Set([
  "trigger", "triggers", "wait_for_trigger", "condition", "conditions", "data", "data_template", "target",
  "event_data", "event_data_template", "variables", "trigger_variables", "fields", "metadata", "for_each",
]);
const SERVICE = /^([a-z0-9_]+)\.([a-z0-9_]+)$/;

/** A device action as the script editor writes it: `{ device_id, domain: "lock", type: "unlock" }`. */
const DEVICE_OPENS: Readonly<Record<string, readonly string[]>> = {
  lock: ["unlock", "open"],
  alarm_control_panel: ["disarm"],
  cover: ["open", "open_tilt", "set_position", "set_tilt_position"],
};

/** Domains whose services say, note or show something, and move nothing. */
const ONLY_TELL: ReadonlySet<string> = new Set([
  "assist_satellite", "calendar", "group", "image", "logbook", "logger", "notify",
  "persistent_notification", "recorder", "system_log", "todo", "tts",
]);
/** The same for single services of an integration that can also move something. */
const ONLY_READ: ReadonlySet<string> = new Set(["browser_mod.more_info", "zwave_js.ping", "zwave_js.refresh_notifications", "zwave_js.refresh_value"]);
/** alarmo.arm, totalconnect.arm_home_instant: arming an alarm opens nothing, whoever does it. */
const ARMS = /^(alarm_)?arm(_|$)/;

/**
 * Could this service open a lock, an alarm or a gate it is given by name? One
 * of Home Assistant's own kinds of device reaches entities of its kind only
 * (light.turn_off with a group leaves the group's lock alone), and what opens
 * among them has rules of its own (lib/ha/opening.ts); a script is looked
 * into, not judged by what it is given. Every other service may.
 */
const mayOpenByName = (domain: string, service: string) =>
  !Object.hasOwn(SCREEN_SERVICES, domain) && !ONLY_TELL.has(domain) && !ONLY_READ.has(`${domain}.${service}`);

/** Every entity written in a step's target or data, wherever it is in there. */
function* namedIn(value: unknown): Generator<string> {
  if (typeof value === "string") {
    for (const part of value.split(",")) {
      const id = part.trim().toLowerCase();
      if (SERVICE.test(id)) yield id;
    }
  } else if (Array.isArray(value)) {
    for (const item of value) yield* namedIn(item);
  } else if (isObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      yield* namedIn(key);
      yield* namedIn(item);
    }
  }
}

/** Looks into scenes, scripts and automations for something that opens. */
class Inspection {
  private readonly byId: Map<string, HaState>;
  private readonly seen = new Set<string>();

  constructor(states: HaState[], private readonly lookUp: (entity: HaState) => Promise<unknown>) {
    this.byId = new Map(states.map((s) => [s.entity_id, s]));
  }

  readonly stateOf = (id: string): HaState | undefined => this.byId.get(id);

  async opens(call: OpeningCall, depth = 0): Promise<boolean> {
    if (opensSomething(call, this.stateOf)) return true;
    for (const id of runsOf(call, this.stateOf)) if (await this.runOpens(id, depth)) return true;
    return false;
  }

  private async runOpens(id: string, depth: number): Promise<boolean> {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    if (depth >= MAX_DEPTH || this.seen.size > MAX_LOOKUPS) return true;
    const entity = this.byId.get(id);
    if (!entity) return true;
    if (id.startsWith("scene.")) return this.sceneOpens(entity);
    let config: unknown;
    try {
      config = await this.lookUp(entity);
    } catch {
      config = null;
    }
    return config === null || config === undefined ? true : this.stepsOpen(config, depth);
  }

  private async sceneOpens(scene: HaState): Promise<boolean> {
    const members = scene.attributes.entity_id;
    // Not one of Home Assistant's own: it does not say what is in it.
    if (!Array.isArray(members)) return false;
    const relevant = members.map(String).filter((id) => this.canOpen(id));
    if (relevant.length === 0) return false;
    let config: unknown;
    try {
      config = await this.lookUp(scene);
    } catch {
      config = null;
    }
    const entities = isObject(config) && isObject(config.entities) ? config.entities : null;
    return !entities || relevant.some((id) => this.leavesOpen(id, entities[id]));
  }

  private canOpen(id: string, groups: string[] = []): boolean {
    const domain = id.split(".")[0];
    if (domain === "lock" || domain === "alarm_control_panel") return true;
    if (domain === "cover") return !isHarmlessCover(this.byId.get(id)?.attributes.device_class);
    const inside = domain === "group" && !groups.includes(id) ? this.byId.get(id)?.attributes.entity_id : undefined;
    return Array.isArray(inside) && inside.some((m) => typeof m === "string" && this.canOpen(m, [...groups, id]));
  }

  /** The state a scene puts this entity in: locked, armed and closed are the only ones that do not open it. */
  private leavesOpen(id: string, wanted: unknown): boolean {
    const state = isObject(wanted) ? wanted.state : wanted;
    if (typeof state !== "string") return true;
    if (id.startsWith("lock.")) return state !== "locked";
    if (id.startsWith("alarm_control_panel.")) return !state.startsWith("armed_");
    if (id.startsWith("cover.")) return state !== "closed";
    return true;
  }

  /** Walks a script's steps, whatever they are nested in. */
  private async stepsOpen(node: unknown, depth: number): Promise<boolean> {
    if (Array.isArray(node)) {
      for (const item of node) if (await this.stepsOpen(item, depth)) return true;
      return false;
    }
    if (!isObject(node)) return false;
    // A blueprint's steps are in the blueprint, which is not in the answer.
    if ("use_blueprint" in node) return true;
    if (node.enabled === false) return false;

    const written = [node.action, node.service, node.service_template].find((v) => typeof v === "string");
    // Home Assistant reads "Lock.Unlock" as lock.unlock.
    const name = typeof written === "string" ? written.trim().toLowerCase() : "";
    if (name) {
      const [, domain, service] = SERVICE.exec(name) ?? [];
      // A template, or something else that does not say what it calls.
      if (!domain) return true;
      const parts = [node.data, node.data_template, node.target];
      const inOnePiece = parts.find((v) => !isMissing(v) && !isObject(v));
      const data: Record<string, unknown> = Object.assign({}, ...parts.slice(0, 2).filter(isObject));
      const service_data = { ...data, target: inOnePiece ?? node.target ?? data.target };
      if (await this.opens({ domain, service, entity_id: node.entity_id, service_data }, depth + 1)) return true;
      if (mayOpenByName(domain, service)) {
        const armsOnly = (id: string) => ARMS.test(service) && id.startsWith("alarm_control_panel.");
        for (const id of namedIn([node.entity_id, ...parts])) if (this.canOpen(id) && !armsOnly(id)) return true;
      }
      if (domain === "scene" && service === "apply") {
        const { entities } = data;
        if (inOnePiece !== undefined || !isObject(entities)) return true;
        if (Object.entries(entities).some(([id, wanted]) => this.canOpen(id.toLowerCase()) && this.leavesOpen(id.toLowerCase(), wanted))) return true;
      }
    }
    if (typeof node.device_id === "string" && typeof node.type === "string" && DEVICE_OPENS[String(node.domain)]?.includes(node.type)) {
      // As a trigger or a condition ("the lock was unlocked") it opens nothing.
      if (!("trigger" in node) && !("platform" in node) && !("condition" in node)) return true;
    }
    if (typeof node.scene === "string" && (await this.opens({ domain: "scene", service: "turn_on", entity_id: node.scene }, depth + 1))) return true;

    for (const [key, value] of Object.entries(node)) {
      if (NOT_STEPS.has(key)) continue;
      if (typeof value === "object" && (await this.stepsOpen(value, depth))) return true;
    }
    return false;
  }
}

/** Can this pair open something at all? Everything else goes on without a question or a database read. */
function worthALook(call: OpeningCall): boolean {
  return ["lock", "alarm_control_panel", "cover", "scene", "script", "automation", "homeassistant"].includes(call.domain);
}

/** Whether the call opens something, as far as Home Assistant says. */
export async function callOpens(
  call: OpeningCall,
  familyId: string,
  connection: Connection | null,
  deps: Pick<OpeningDeps, "states" | "contents"> = live,
): Promise<boolean> {
  // Unlocking and disarming need no look at the house.
  if (opensSomething(call, () => undefined) && (call.domain === "lock" || call.domain === "alarm_control_panel")) return true;
  // A group or a target that is not clear counts as opening here, so it goes on to the look.
  if (!opensSomething(call, () => undefined) && runsOf(call, () => undefined).length === 0) return false;
  // Home Assistant not readable: every cover counts as one that opens.
  const states = await deps.states(familyId).catch(() => [] as HaState[]);
  return new Inspection(states, (entity) => deps.contents(connection, entity)).opens(call);
}

/**
 * Null when the call may go, else the response to send instead: 403
 * `pin_required` or `pin_wrong`, 429 `rate_limited` (as /api/pin), or 503
 * when the setting or the PIN could not be read.
 */
export async function refuseOpening(
  session: SessionContext,
  call: OpeningCall,
  pin: unknown,
  connection: Connection | null,
  deps: OpeningDeps = live,
): Promise<NextResponse | null> {
  if (!worthALook(call)) return null;
  try {
    // A family that has removed its PIN has nothing to be asked for.
    if (!(await deps.switchedOn(session.familyId)) || !(await deps.hasPin(session.familyId))) return null;
    if (!(await callOpens(call, session.familyId, connection, deps))) return null;
    return await requirePin(session.familyId, pin);
  } catch {
    // Not knowing whether the PIN is wanted is not permission.
    return NextResponse.json({ error: "Could not check whether this needs the PIN" }, { status: 503 });
  }
}
