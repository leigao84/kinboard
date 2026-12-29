/**
 * One table for what each Home Assistant domain looks like and does on a
 * tile: its icon, its tone, the word for its state, the number worth showing
 * and the control it offers.
 *
 * Before this, the room screen and the detail sheet each kept their own list
 * of cover, lock, media, vacuum and climate states, and a new device class
 * had to be taught to both. The words are unchanged: `stateWord` returns the
 * i18n key (under `homeAutomation.`) each surface already used, and the
 * vocabularies themselves still live in `ha-entity-display.ts`.
 */

import {
  AppWindow,
  Activity,
  Battery,
  Blinds,
  Bot,
  Circle,
  CircleGauge,
  Cloud,
  CloudRain,
  Clapperboard,
  DoorClosed,
  DoorOpen,
  Droplet,
  Droplets,
  Fan,
  Flame,
  Gauge,
  Lightbulb,
  Lock,
  List,
  LockOpen,
  MousePointerClick,
  Play,
  Power,
  PlugZap,
  Ruler,
  ShieldAlert,
  Siren,
  SlidersHorizontal,
  Speaker,
  Thermometer,
  Timer,
  ToggleLeft,
  Waves,
  Weight,
  Wind,
  Zap,
  type LucideIcon,
} from "lucide-react";
import {
  ALARM_STATE_KEYS,
  binarySensorStateKey,
  isRestingUnknown,
  longTailStateWord,
  numberControlKind,
  type StateWord,
} from "@/lib/ha-entity-display";
import {
  CLIMATE_FEATURE,
  COVER_FEATURE,
  MEDIA_PLAYER_FEATURE,
  VALVE_FEATURE,
  optionList,
  supportsFeature,
} from "@/lib/ha-features";
import { dangerousAction } from "@/lib/ha-dangerous-actions";
import { formatEntityReading, readEntity } from "@/lib/ha/reading";
import type { HAServiceCall } from "@/types/home-assistant";

export type Tone = "active" | "idle" | "alert" | "unknown";

/**
 * The device-card state tokens from globals.css. They hold bare HSL numbers,
 * so each is wrapped in `hsl()`; a tone follows light and dark mode on its own.
 */
export const TONE_TOKEN: Record<Tone, string> = {
  active: "hsl(var(--state-on))",
  idle: "hsl(var(--state-off))",
  alert: "hsl(var(--state-alert))",
  unknown: "hsl(var(--muted-foreground))",
};

/** A tone colour at low alpha: the circle behind a tile's icon, and the detail sheet's header. */
export const toneTint = (tone: Tone) => `color-mix(in srgb, ${TONE_TOKEN[tone]} 14%, transparent)`;

export type TileControl =
  | "toggle"
  | "run"
  | "lock"
  | "cover"
  | "climate"
  | "media"
  | "press"
  | "number"
  | "select"
  | "valve"
  /** On and off for a `climate.*` that is not a room's thermostat: a car's air conditioning. */
  | "power"
  | "none";

export interface EntityLike {
  entity_id: string;
  state: string;
  attributes?: Record<string, unknown>;
  last_changed?: string;
}

export function domainOf(entityId: string): string {
  const dot = entityId.indexOf(".");
  return dot === -1 ? entityId : entityId.slice(0, dot);
}

function deviceClassOf(entity: EntityLike): string | undefined {
  const dc = entity.attributes?.device_class;
  return typeof dc === "string" ? dc : undefined;
}

function isNoReading(state: string): boolean {
  const s = state.trim().toLowerCase();
  return s === "unavailable" || s === "unknown";
}

const DOMAIN_ICON: Record<string, LucideIcon> = {
  light: Lightbulb,
  switch: Power,
  input_boolean: ToggleLeft,
  lock: Lock,
  cover: Blinds,
  climate: Thermometer,
  media_player: Speaker,
  vacuum: Bot,
  fan: Fan,
  scene: Clapperboard,
  script: Play,
  automation: Play,
  alarm_control_panel: ShieldAlert,
  button: MousePointerClick,
  input_button: MousePointerClick,
  number: SlidersHorizontal,
  input_number: SlidersHorizontal,
  select: List,
  input_select: List,
  siren: Siren,
  humidifier: Droplet,
  valve: CircleGauge,
};

const DEVICE_CLASS_ICON: Record<string, LucideIcon> = {
  door: DoorClosed,
  garage_door: DoorClosed,
  window: AppWindow,
  motion: Activity,
  occupancy: Activity,
  presence: Activity,
  moisture: Droplets,
  water: Droplets,
  smoke: Flame,
  gas: Wind,
  carbon_monoxide: Wind,
  temperature: Thermometer,
  humidity: Droplet,
  battery: Battery,
  power: Zap,
  energy: PlugZap,
  aqi: Wind,
  pm25: Cloud,
  pm10: Cloud,
  volatile_organic_compounds: Cloud,
  distance: Ruler,
  duration: Timer,
  precipitation: CloudRain,
  speed: Gauge,
  wind_speed: Wind,
  volume: Waves,
  weight: Weight,
};

/**
 * The key under `homeAutomation.sensorDeviceClass` for a sensor's device
 * class, or null when there is no word for it (callers then fall back to the
 * generic "Sensor").
 */
const SENSOR_CLASS_KEYS: ReadonlySet<string> = new Set([
  "battery", "carbon_dioxide", "carbon_monoxide", "current", "energy", "humidity",
  "illuminance", "power", "pressure", "signal_strength", "temperature", "voltage",
  "gas", "moisture", "timestamp",
  "aqi", "distance", "duration", "precipitation", "speed", "water", "wind_speed",
  "volume", "weight", "pm25", "pm10", "volatile_organic_compounds",
]);

/**
 * What to print for a sensor's class: a translated word when there is one,
 * the humanised class otherwise, null when the sensor has no class at all.
 */
export function sensorClassLabel(
  deviceClass: string | undefined,
): { key: string } | { text: string } | null {
  if (!deviceClass) return null;
  const key = sensorClassKey(deviceClass);
  return key ? { key } : { text: deviceClass.replaceAll("_", " ") };
}

export function sensorClassKey(deviceClass: string | undefined): string | null {
  return deviceClass && SENSOR_CLASS_KEYS.has(deviceClass) ? deviceClass : null;
}

/** The domain's icon, with the device class winning where it says more. */
export function iconFor(entity: EntityLike): LucideIcon {
  const domain = domainOf(entity.entity_id);
  const dc = deviceClassOf(entity);
  if (dc && (domain === "binary_sensor" || domain === "sensor")) {
    if (dc === "door" || dc === "garage_door" || dc === "opening") {
      return entity.state === "on" ? DoorOpen : DoorClosed;
    }
    const byClass = DEVICE_CLASS_ICON[dc];
    if (byClass) return byClass;
  }
  if (domain === "lock" && entity.state === "unlocked") return LockOpen;
  // A valve says what it carries: water, gas, or (no class) the generic dial.
  if (domain === "valve" && dc === "water") return Droplets;
  if (domain === "valve" && dc === "gas") return Flame;
  return DOMAIN_ICON[domain] ?? (domain === "sensor" ? Gauge : Circle);
}

/**
 * The binary sensors that raise the live safety banner (smoke, leak, gas and
 * carbon monoxide), wherever they are in Home Assistant, catalogue or not.
 * The one list: the server's used set (lib/ha/used-entities.ts), the banner
 * (hooks/use-safety-alerts.ts) and the tile's alert tone below all read it.
 */
export const SAFETY_ALERT_CLASSES = ["smoke", "moisture", "gas", "carbon_monoxide"] as const;
export type SafetyAlertClass = (typeof SAFETY_ALERT_CLASSES)[number];
const SAFETY_CLASS_SET: ReadonlySet<string> = new Set(SAFETY_ALERT_CLASSES);

/** A binary sensor of one of SAFETY_ALERT_CLASSES, whatever its state. */
export function isSafetySensor(entity: Pick<EntityLike, "entity_id" | "attributes">): boolean {
  if (domainOf(entity.entity_id) !== "binary_sensor") return false;
  const dc = entity.attributes?.device_class;
  return typeof dc === "string" && SAFETY_CLASS_SET.has(dc);
}

/**
 * A safety sensor that is going off right now. Only `on` counts:
 * `unavailable` and `unknown` say nothing about smoke, and a dead detector is
 * the slow "unavailable" hint's job, not the banner's.
 */
export function isSafetyAlert(entity: EntityLike): boolean {
  return entity.state === "on" && isSafetySensor(entity);
}

/** The family's `ha_safety_alerts` or `ha_burglar_alerts` setting: on unless it is saved as `false`. */
export function safetyAlertsOn(value: unknown): boolean {
  return value !== false;
}

/** The house's own alarm system, whatever its state. */
export function isBurglarAlarm(entity: Pick<EntityLike, "entity_id">): boolean {
  return domainOf(entity.entity_id) === "alarm_control_panel";
}

/**
 * A burglar alarm that has been set off. `pending` is not one: that is the
 * delay in which the family comes in and disarms it.
 */
export function isBurglarAlert(entity: EntityLike): boolean {
  return entity.state === "triggered" && isBurglarAlarm(entity);
}

/** What a line of the live banner is about: a detector's class, or the burglar alarm. */
export type AlertKind = SafetyAlertClass | "burglar";

/** The tile's alert tone: the safety classes, and two more that only colour a tile. */
const ALERT_TONE_CLASSES: readonly string[] = [...SAFETY_ALERT_CLASSES, "safety", "problem"];
const ACTIVE_STATES = ["on", "open", "unlocked", "playing", "cleaning"];
const CLIMATE_ACTIVE_ACTIONS = ["heating", "cooling", "drying", "fan"];

export function toneFor(entity: EntityLike): Tone {
  if (isNoReading(entity.state)) return "unknown";
  const domain = domainOf(entity.entity_id);
  // A climate entity's state is its mode; what it is doing is hvac_action.
  if (domain === "climate") {
    const action = entity.attributes?.hvac_action;
    return typeof action === "string" && CLIMATE_ACTIVE_ACTIONS.includes(action) ? "active" : "idle";
  }
  if (
    (domain === "alarm_control_panel" && entity.state === "triggered") ||
    (domain === "lock" && entity.state === "jammed")
  ) {
    return "alert";
  }
  if (domain === "binary_sensor" && entity.state === "on") {
    const dc = deviceClassOf(entity);
    if (dc && ALERT_TONE_CLASSES.includes(dc)) return "alert";
  }
  return ACTIVE_STATES.includes(entity.state) ? "active" : "idle";
}

/*
  The enum states each domain has words for. A value outside its list falls
  through to the long tail and then to the caller, which is how a vendor's
  extra state stays readable instead of throwing a missing-key error.
*/
const ENUM_WORDS: Record<string, { namespace: string; states: readonly string[] }> = {
  cover: { namespace: "coverState", states: ["open", "opening", "closed", "closing"] },
  lock: { namespace: "lockState", states: ["locked", "unlocked", "locking", "unlocking", "jammed"] },
  media_player: {
    namespace: "mediaPlayerState",
    states: ["playing", "paused", "idle", "off", "standby", "buffering"],
  },
  vacuum: {
    namespace: "vacuumStatus",
    states: ["cleaning", "docked", "paused", "idle", "returning", "error", "charging"],
  },
  climate: {
    namespace: "hvacMode",
    states: ["auto", "heat", "cool", "heat_cool", "dry", "fan_only", "off"],
  },
  alarm_control_panel: { namespace: "alarmState", states: ALARM_STATE_KEYS },
};

/**
 * The i18n key (under `homeAutomation.`) for this entity's state, or null when
 * the state is a plain number, a bare on/off or has no reading, and the caller
 * shows `mainValue` or its own on/off wording.
 */
export function stateWord(entity: EntityLike): StateWord | null {
  if (isNoReading(entity.state)) return null;
  const domain = domainOf(entity.entity_id);
  const enumWords = ENUM_WORDS[domain];
  if (enumWords?.states.includes(entity.state)) {
    return { key: `${enumWords.namespace}.${entity.state}` };
  }
  if (domain === "binary_sensor") {
    if (entity.state !== "on" && entity.state !== "off") return null;
    return { key: `binarySensorState.${binarySensorStateKey(deviceClassOf(entity), entity.state)}` };
  }
  return longTailStateWord(domain, entity.state, entity.attributes);
}

function degrees(value: number, locale: string): string {
  return `${value.toLocaleString(locale, { maximumFractionDigits: 1 })}°`;
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** The one number or line worth showing next to the state, or null. */
export function mainValue(entity: EntityLike, locale: string): string | null {
  const domain = domainOf(entity.entity_id);
  const attrs = entity.attributes ?? {};
  switch (domain) {
    case "light": {
      const brightness = finite(attrs.brightness);
      if (entity.state !== "on" || brightness === undefined) return null;
      return `${Math.round((brightness / 255) * 100)}%`;
    }
    case "cover": {
      const position = finite(attrs.current_position);
      return position === undefined ? null : `${Math.round(position)}%`;
    }
    case "climate": {
      const current = finite(attrs.current_temperature);
      const target = finite(attrs.temperature);
      if (current !== undefined && target !== undefined) {
        return `${degrees(current, locale)} → ${degrees(target, locale)}`;
      }
      if (current !== undefined) return degrees(current, locale);
      return target === undefined ? null : degrees(target, locale);
    }
    case "media_player": {
      const title = attrs.media_title;
      return typeof title === "string" && title.length > 0 ? title : null;
    }
    case "sensor":
    case "number":
    case "input_number": {
      const reading = readEntity({
        state: entity.state,
        last_changed: entity.last_changed,
        attributes: {
          device_class: deviceClassOf(entity),
          unit_of_measurement:
            typeof attrs.unit_of_measurement === "string" ? attrs.unit_of_measurement : undefined,
        },
      });
      if (reading.kind === "unknown" || reading.kind === "unavailable") return null;
      return formatEntityReading(reading, { locale });
    }
    default:
      return null;
  }
}

/*
  Not `automation`: on a wall panel a stray tap would switch an automation off
  and nothing on the tile would say why the hall light stopped coming on. Its
  switch is in the sheet, one deliberate tap further. `siren` is here because
  sounding one goes through the §6 confirmation like any other call.
*/
const TOGGLE_DOMAINS = ["light", "switch", "fan", "input_boolean", "humidifier", "siren"];

/**
 * What a tile for this entity can do, honouring the entity's own feature bits.
 *
 * The rule throughout: the tile offers the one everyday action, and only what
 * the entity says it supports; anything subtler (a range thermostat, a
 * slider, a player's source list) stays in the sheet.
 */
export function tileControl(entity: EntityLike): TileControl {
  const domain = domainOf(entity.entity_id);
  const attrs = entity.attributes;
  if (TOGGLE_DOMAINS.includes(domain)) return "toggle";
  switch (domain) {
    case "scene":
    case "script":
      return "run";
    case "lock":
      return "lock";
    case "cover":
      /*
        No `supported_features` at all is not "supports nothing": it is a
        tile still loading, or an unavailable cover whose attributes Home
        Assistant stripped. Open and Close stay on it, disabled, as they always
        were, rather than the tile changing shape when the reading arrives.
      */
      if (attrs?.supported_features === undefined) return "cover";
      return supportsFeature(attrs, COVER_FEATURE.OPEN) || supportsFeature(attrs, COVER_FEATURE.CLOSE)
        ? "cover"
        : "none";
    case "climate":
      // One target only: a heat_cool thermostat has two, and ± cannot say which.
      if (finite(attrs?.target_temp_high) !== undefined) return "none";
      return finite(attrs?.temperature) !== undefined ||
        supportsFeature(attrs, CLIMATE_FEATURE.TARGET_TEMPERATURE)
        ? "climate"
        : "none";
    case "media_player":
      return supportsFeature(attrs, MEDIA_PLAYER_FEATURE.PAUSE) ||
        supportsFeature(attrs, MEDIA_PLAYER_FEATURE.PLAY)
        ? "media"
        : "none";
    case "button":
    case "input_button":
      return "press";
    case "number":
    case "input_number":
      // A slider wants the sheet's width; only the stepper kind fits on a tile.
      return numberControlKind(attrs ?? {}) === "stepper" ? "number" : "none";
    case "select":
    case "input_select":
      return optionList(attrs?.options).length > 0 ? "select" : "none";
    case "valve":
      // As a cover: no feature list yet keeps Open and Close, held disabled.
      if (attrs?.supported_features === undefined) return "valve";
      return supportsFeature(attrs, VALVE_FEATURE.OPEN) || supportsFeature(attrs, VALVE_FEATURE.CLOSE)
        ? "valve"
        : "none";
    default:
      return "none";
  }
}

/**
 * The state an entity should show while a call is on its way — the guess the
 * surface's runner (`useEntityAction`) holds until the poll moves — or `null`
 * for a call whose outcome is not a state we can name in advance.
 *
 * The tiles name their guesses where they send; the detail sheet's fifty-odd
 * controls state only the service, so they read it here. Deliberately narrow:
 * a scene's `turn_on` is an activation, not "on", a cover's stop leaves it
 * wherever it was, and a thermostat's target is not its state (its mode is).
 */
export function expectedStateOf(call: HAServiceCall): string | null {
  const { domain, service } = call;
  const data = call.service_data ?? {};
  if (TOGGLE_DOMAINS.includes(domain) || domain === "automation") {
    // Home Assistant turns a light off when it is told brightness 0.
    if (domain === "light" && service === "turn_on" && (data.brightness === 0 || data.brightness_pct === 0)) {
      return "off";
    }
    if (service === "turn_on") return "on";
    if (service === "turn_off") return "off";
    return null;
  }
  switch (`${domain}.${service}`) {
    // On its way, not there yet: only Home Assistant says "Locked" or "Armed".
    case "lock.lock":
      return "locking";
    case "lock.unlock":
      return "unlocking";
    case "alarm_control_panel.alarm_disarm":
      return "disarming";
    case "alarm_control_panel.alarm_arm_home":
    case "alarm_control_panel.alarm_arm_away":
    case "alarm_control_panel.alarm_arm_night":
    case "alarm_control_panel.alarm_arm_vacation":
    case "alarm_control_panel.alarm_arm_custom_bypass":
      return "arming";
    case "cover.open_cover":
    case "valve.open_valve":
      return "open";
    case "cover.close_cover":
    case "valve.close_valve":
      return "closed";
    case "cover.set_cover_position":
    case "valve.set_valve_position": {
      const position = finite(data.position);
      return position === undefined ? null : position > 0 ? "open" : "closed";
    }
    case "media_player.media_play":
      return "playing";
    case "media_player.media_pause":
      return "paused";
    case "media_player.turn_off":
      return "off";
    case "climate.set_hvac_mode":
      return typeof data.hvac_mode === "string" ? data.hvac_mode : null;
    case "climate.turn_off":
      return "off";
    case "select.select_option":
    case "input_select.select_option":
      return typeof data.option === "string" ? data.option : null;
    case "number.set_value":
    case "input_number.set_value": {
      const value = finite(data.value);
      return value === undefined ? null : String(value);
    }
    default:
      return null;
  }
}

/**
 * The state a lock or alarm call ends in, or `null` for every other call.
 *
 * The household leaves the house on these, so a surface says "Locking…" until
 * Home Assistant reports the end, and "Not confirmed" when it never does
 * (`useEntityAction`).
 */
export function confirmedStateOf(call: Pick<HAServiceCall, "domain" | "service">): string | null {
  switch (`${call.domain}.${call.service}`) {
    case "lock.lock":
      return "locked";
    case "lock.unlock":
      return "unlocked";
    case "alarm_control_panel.alarm_disarm":
      return "disarmed";
    case "alarm_control_panel.alarm_arm_home":
    case "alarm_control_panel.alarm_arm_away":
    case "alarm_control_panel.alarm_arm_night":
    case "alarm_control_panel.alarm_arm_vacation":
    case "alarm_control_panel.alarm_arm_custom_bypass":
      return call.service.replace("alarm_arm_", "armed_");
    default:
      return null;
  }
}

/** Whether calling `service` on this entity needs the household's confirmation. */
export function isDangerous(entity: EntityLike, service: string): boolean {
  return (
    dangerousAction(
      { domain: domainOf(entity.entity_id), service, entity_id: entity.entity_id },
      entity.attributes,
    ) !== undefined
  );
}

export { isRestingUnknown };
