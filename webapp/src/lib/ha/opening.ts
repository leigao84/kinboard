/**
 * Which service calls open the house: unlocking a lock, disarming an alarm,
 * opening a garage door or gate. For the family's "Opening needs the PIN"
 * setting (lib/ha/opening-guard.ts asks for it on the server; the screens use
 * the same rule to put the number pad up straight away). Locking, arming,
 * closing and stopping are never among them.
 *
 * Pure, and small: it is in the browser too.
 */

/** What a cover's `device_class` says when it is a plain window covering. */
const HARMLESS_COVERS: ReadonlySet<string> = new Set(["awning", "blind", "curtain", "damper", "shade", "shutter"]);

/**
 * Is this cover one that nobody walks in through? Only when Home Assistant
 * says so: a garage opener often reports `door`, or no class at all. A blind
 * without a class can be given one there ("Show as").
 */
export function isHarmlessCover(deviceClass: unknown): boolean {
  return typeof deviceClass === "string" && HARMLESS_COVERS.has(deviceClass.trim().toLowerCase());
}

interface Target {
  entity_id: string;
  attributes: Record<string, unknown>;
}

export interface OpeningCall {
  domain: string;
  service: string;
  entity_id?: unknown;
  service_data?: unknown;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const domainOf = (id: string) => id.slice(0, id.indexOf("."));

const OTHER_TARGETS = ["area_id", "device_id", "floor_id", "label_id"] as const;

/** The entities a call names; `unclear` when it also reaches some it does not name. */
export function callTargets(call: OpeningCall): { ids: string[]; unclear: boolean } {
  const data = isObject(call.service_data) ? call.service_data : {};
  const target = isObject(data.target) ? data.target : {};
  const ids: string[] = [];
  // A target in one piece of template text could be anything.
  let unclear = data.target !== undefined && data.target !== null && !isObject(data.target);
  for (const value of [call.entity_id, data.entity_id, target.entity_id]) {
    if (value === undefined || value === null || value === "none") continue;
    for (const id of Array.isArray(value) ? value : String(value).split(",")) {
      const text = String(id).trim();
      if (/^[a-z0-9_]+\.[a-z0-9_]+$/.test(text)) ids.push(text);
      else unclear = true;
    }
  }
  for (const key of OTHER_TARGETS) if (data[key] !== undefined || target[key] !== undefined) unclear = true;
  return { ids, unclear: unclear || ids.length === 0 };
}

type StateOf = (entityId: string) => Target | undefined;

/** As callTargets, with every group replaced by what is in it. A group whose members are not known is unclear. */
function reached(call: OpeningCall, stateOf: StateOf): { ids: string[]; unclear: boolean } {
  const named = callTargets(call);
  const ids = new Set<string>();
  const groups = new Set<string>();
  let unclear = named.unclear;
  const add = (id: string) => {
    if (!id.startsWith("group.")) return void ids.add(id);
    if (groups.has(id)) return;
    groups.add(id);
    const inside = stateOf(id)?.attributes.entity_id;
    if (Array.isArray(inside)) for (const member of inside) add(String(member));
    else unclear = true;
  };
  named.ids.forEach(add);
  return { ids: [...ids], unclear };
}

/** Lowering a door that is open to 80 to 20 is closing it. */
function movesUp(wanted: unknown, current: unknown): boolean {
  const to = typeof wanted === "string" && wanted.trim() !== "" ? Number(wanted) : wanted;
  if (typeof to !== "number" || !Number.isFinite(to)) return true;
  if (to <= 0) return false;
  return typeof current !== "number" || to > current;
}

/**
 * Does this call open something? `stateOf` answers with what Home Assistant
 * reports for an entity; one it does not know counts as something that opens.
 *
 * What is in a scene, a script or an automation is looked up on the server
 * (runsOf); a call that does not say which one it runs counts as opening.
 */
export function opensSomething(call: OpeningCall, stateOf: StateOf): boolean {
  const { domain, service } = call;
  const data = isObject(call.service_data) ? call.service_data : {};
  if (domain === "lock") return service === "unlock" || service === "open";
  if (domain === "alarm_control_panel") return service === "alarm_disarm";

  const { ids: all, unclear } = reached(call, stateOf);
  /** The covers it moves that somebody could walk in through. */
  const guarded = all.filter((id) => (domain === "cover" || domainOf(id) === "cover") && !isHarmlessCover(stateOf(id)?.attributes.device_class));

  if (domain === "cover") {
    if (service === "open_cover" || service === "open_cover_tilt" || service === "toggle" || service === "toggle_cover_tilt") {
      return unclear || guarded.length > 0;
    }
    const position =
      service === "set_cover_position" ? (["position", "current_position"] as const)
      : service === "set_cover_tilt_position" ? (["tilt_position", "current_tilt_position"] as const)
      : null;
    if (!position) return false;
    if (unclear) return movesUp(data[position[0]], undefined);
    return guarded.some((id) => movesUp(data[position[0]], stateOf(id)?.attributes[position[1]]));
  }

  // Home Assistant's generic pair goes to each entity's own domain. Which way
  // that turns a lock is not worth guessing at.
  if (domain === "homeassistant" && (service === "turn_on" || service === "turn_off" || service === "toggle")) {
    return unclear || guarded.length > 0 || all.some((id) => domainOf(id) === "lock" || domainOf(id) === "alarm_control_panel");
  }
  return runsNamed(call) && unclear;
}

/** Does it run the scenes, scripts or automations it names? */
function runsNamed({ domain, service }: OpeningCall): boolean {
  return (
    (domain === "scene" && service === "turn_on") ||
    (domain === "script" && (service === "turn_on" || service === "toggle")) ||
    (domain === "automation" && service === "trigger") ||
    (domain === "homeassistant" && (service === "turn_on" || service === "toggle"))
  );
}

/** The scenes, scripts and automations a call runs, in groups too, whose content decides. */
export function runsOf(call: OpeningCall, stateOf: StateOf): string[] {
  const { domain, service } = call;
  if (domain === "script" && !["turn_on", "turn_off", "toggle", "reload"].includes(service)) return [`script.${service}`];
  if (!runsNamed(call)) return [];
  return reached(call, stateOf).ids.filter((id) => ["scene", "script"].includes(domainOf(id)) || (domain === "automation" && domainOf(id) === "automation"));
}
