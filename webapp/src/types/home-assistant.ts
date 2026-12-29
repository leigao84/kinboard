// Home Assistant Types

import type { VehicleConfig } from "@/plugins/vehicles/config";

// Entity state from HA REST API
export interface HAEntityState {
  entity_id: string;
  state: string;
  attributes: {
    friendly_name?: string;
    unit_of_measurement?: string;
    device_class?: string;
    icon?: string;
    brightness?: number;
    color_temp?: number;
    rgb_color?: [number, number, number];
    battery_level?: number;
    status?: string;
    fan_speed?: string;
    fan_speed_list?: string[];
    supported_features?: number;
    // Media player attributes
    media_title?: string;
    media_artist?: string;
    media_album_name?: string;
    media_content_type?: string;
    media_duration?: number;
    media_position?: number;
    entity_picture?: string;
    volume_level?: number;
    is_volume_muted?: boolean;
    source?: string;
    source_list?: string[];
    // Cover attributes
    current_position?: number;
    current_tilt_position?: number;
    // Person/tracker attributes
    latitude?: number;
    longitude?: number;
    gps_accuracy?: number;
    source_type?: string;
    // Weather attributes
    temperature?: number;
    humidity?: number;
    pressure?: number;
    wind_speed?: number;
    wind_bearing?: number;
    forecast?: WeatherForecast[];
    // Lock attributes
    changed_by?: string;
    code_format?: string;
    // Alarm attributes
    code_arm_required?: boolean;
    supported_features_alarm?: number;
    [key: string]: unknown;
  };
  last_changed: string;
  last_updated: string;
  context: {
    id: string;
    parent_id: string | null;
    user_id: string | null;
  };
}

// Weather forecast from HA
export interface WeatherForecast {
  datetime: string;
  temperature: number;
  templow?: number;
  condition: string;
  precipitation_probability?: number;
  precipitation?: number;
  wind_speed?: number;
}

// Simplified entity for frontend
export interface HAEntity {
  entity_id: string;
  domain: string;
  name: string;
  state: string;
  attributes: HAEntityState["attributes"];
  last_changed: string;
}

// ===================
// ROOM CONFIGURATION
// ===================

// Room icon options (using Lucide icon names)
export type RoomIcon =
  | "home"
  | "bed-double"
  | "sofa"
  | "utensils"
  | "bath"
  | "car"
  | "tree"
  | "briefcase"
  | "baby"
  | "tv"
  | "door-open"
  | "warehouse"
  | "lamp"
  | "armchair"
  | "washing-machine"
  | "coffee"
  | "book";

// Room icon metadata for UI
export const ROOM_ICONS: { value: RoomIcon; label: string }[] = [
  { value: "home", label: "Haus" },
  { value: "bed-double", label: "Schlafzimmer" },
  { value: "sofa", label: "Wohnzimmer" },
  { value: "utensils", label: "Küche" },
  { value: "bath", label: "Badezimmer" },
  { value: "car", label: "Garage" },
  { value: "tree", label: "Garten" },
  { value: "briefcase", label: "Büro" },
  { value: "baby", label: "Kinderzimmer" },
  { value: "tv", label: "Medienraum" },
  { value: "door-open", label: "Flur" },
  { value: "warehouse", label: "Keller" },
  { value: "lamp", label: "Lampe" },
  { value: "armchair", label: "Lesezimmer" },
  { value: "washing-machine", label: "Waschküche" },
  { value: "coffee", label: "Esszimmer" },
  { value: "book", label: "Bibliothek" },
];

// Energy configuration for energy dashboard
export interface EnergyConfig {
  // Power sensors (W)
  solar_power?: string;
  battery_power?: string;              // Combined battery power (positive=charge, negative=discharge)
  battery_charge_power?: string;       // Separate charge power sensor
  battery_discharge_power?: string;    // Separate discharge power sensor
  grid_power?: string;                 // Combined grid power (positive=import, negative=export)
  grid_import_power?: string;          // Separate grid import power sensor
  grid_export_power?: string;          // Separate grid export power sensor
  grid_to_battery_power?: string;      // Power flowing from grid to battery (W)
  home_consumption?: string;           // Optional - calculated from power balance if not set

  // Energy sensors (kWh)
  solar_energy_today?: string;
  battery_energy_in?: string;
  battery_energy_out?: string;
  grid_import?: string;
  grid_export?: string;
  grid_to_battery_energy?: string;     // Energy loaded into battery from grid (kWh)

  // Battery state
  battery_soc?: string;

  /**
   * Flip the sign of a sensor that counts the other way (a battery that is
   * negative while charging, a grid meter that is negative for import). Off
   * unless set, so a stored config reads exactly as before.
   */
  invert?: Partial<Record<"battery_power" | "grid_power" | "solar_power" | "home_consumption", boolean>>;

  /**
   * Whether the house-consumption sensor already counts the wallbox. Unset
   * means yes (most meters report the whole house); only `false` is stored.
   * Off: the cars' charging power is added on top of the sensor. Without a
   * house sensor the house is the balance of the others, which includes the
   * car either way (plugins/energy/model.ts `withWallbox`).
   */
  home_includes_wallbox?: boolean;

  // Cost configuration
  cost_per_kwh_import?: number;
  cost_per_kwh_export?: number;
  currency?: string;

  // Screensaver display option
  show_on_screensaver?: boolean;

  // Chart configuration - which entities to show in each chart
  power_chart_entities?: Array<{
    entity_id: string;
    label: string;
    color: string;
  }>;
  energy_chart_entities?: Array<{
    entity_id: string;
    label: string;
    color: string;
  }>;
}

// Settings stored in the database. An older row can also hold `dashboards`,
// `dashboard_cards` and `rooms_config`: migration 010 made catalogue rows of
// them, nothing reads them any more, and a save keeps them as they are.
export interface HomeAssistantSettings {
  url: string;
  access_token: string;
  last_connected?: string;

  // Energy configuration
  energy_config?: EnergyConfig;

  // The one-Tesla config from before vehicles had a table. Migration 046
  // copied it into `vehicles`; it is left in the row (whether to delete it is
  // an open decision) but nothing reads it any more.
  tesla_config?: VehicleConfig;

  /**
   * A script or scene tile asks for a second tap before it runs (the first
   * arms it for a moment), so a stray tap on a wall display can't open a gate.
   * On unless switched off: missing means on.
   */
  tile_run_tap_twice?: boolean;

  // Home Assistant's own dashboards, each a tab on Home Automation
  embedded_dashboards?: HaEmbeddedDashboard[];

  /** The name of the page's own first tab, the rooms and devices; empty means "Devices" in the app's language. */
  devices_tab_title?: string;

  /**
   * The address a browser opens Home Assistant at, for those tabs. Only set
   * when it differs from `url`, which is the address Tiedenwerk's server uses
   * and may be one a tablet cannot reach (a Docker service name, say).
   */
  embed_url?: string;
}

/**
 * A Home Assistant dashboard shown inside Tiedenwerk: a tab on the Home
 * Automation page holding the dashboard itself, in a frame. Home Assistant
 * draws it, so custom cards and themes look as they do there. Home Assistant
 * has to allow being shown inside another page, and the wall display signs in
 * to it once inside the tab (wiki: Home-Assistant, "Home Assistant dashboards
 * as tabs").
 */
export interface HaEmbeddedDashboard {
  id: string;
  /** The tab's label. */
  title: string;
  /** The dashboard's path in Home Assistant, as in its address: "dashboard-kitchen", "lovelace". */
  path: string;
  /**
   * Hide Home Assistant's sidebar, and its header, in the tab. The kiosk-mode
   * card (HACS) does both from the address (`?kiosk`, `?hide_sidebar`,
   * `?hide_header`); without that card Home Assistant ignores them. The
   * header holds the dashboard's own tabs (its views), so a dashboard with
   * more than one keeps it.
   */
  hide_sidebar: boolean;
  hide_header: boolean;
  /**
   * Also an entry of its own in the navigation, opening the dashboard on a
   * page of its own (`/ha/<id>`). Hideable per device like every entry.
   */
  in_nav?: boolean;
  /** That entry's icon: a Lucide icon from lib/dashboard-nav-icons.ts, or none for the dashboard icon. */
  nav_icon?: string | null;
  /**
   * Let the dashboard use the microphone, for a voice-recorder or intercom
   * card. Off unless switched on; the browser still asks, in Tiedenwerk's name.
   */
  microphone?: boolean;
}

/** One of the household's Home Assistant dashboards, as listed for picking. */
export interface HaDashboardChoice {
  path: string;
  title: string;
  /** Home Assistant opens it for administrators only. */
  admin_only: boolean;
}

// Service call request
export interface HAServiceCall {
  domain: string;
  service: string;
  entity_id?: string;
  service_data?: Record<string, unknown>;
}

/**
 * One service call for several entities at once ("All off"). The services
 * route accepts a list (`isEntityIdList`), and Home Assistant runs it as one
 * call, so one unreachable bulb cannot stop the rest.
 */
export interface HAServiceCallMany extends Omit<HAServiceCall, "entity_id"> {
  entity_id: string[];
}

// HA config info from /api/config
export interface HAConfig {
  location_name: string;
  version: string;
  state: string;
  components: string[];
  latitude: number;
  longitude: number;
  unit_system: {
    length: string;
    mass: string;
    temperature: string;
    volume: string;
  };
}

// History data types
export interface HistoryPoint {
  timestamp: string;
  state: number;
}

export interface EntityHistory {
  entity_id: string;
  history: HistoryPoint[];
}

export interface StatisticsPeriod {
  start: string;
  end: string;
  mean?: number;
  min?: number;
  max?: number;
  sum?: number;
  change?: number;
}

// Camera configuration
export type CameraStreamType = "webrtc" | "rtsp" | "mjpeg";

export interface CameraConfig {
  id: string;
  name: string;
  stream_type: CameraStreamType;
  stream_url: string;          // RTSP/MJPEG URL or WebRTC signaling URL
  /**
   * Optional smaller stream for a weak connection: an address, or the name of
   * a go2rtc stream (lib/camera-small-stream.ts). Never for MJPEG.
   */
  small_stream_url?: string;
  snapshot_url?: string;       // Optional snapshot URL for thumbnail
  // Authentication (for cameras requiring digest/basic auth)
  auth?: {
    username: string;
    password: string;
    type: "basic" | "digest";
  };
  /**
   * An address's own login, where `auth` belongs to the other address or
   * would send this one to another host (lib/camera-login.ts). Written by the
   * server.
   */
  stream_auth?: { username: string; password: string };
  small_stream_auth?: { username: string; password: string };
  snapshot_auth?: { username: string; password: string };
  webrtc_config?: {
    stun_server?: string;      // STUN server URL; none is asked without it (lib/camera-stun.ts)
    turn_server?: string;      // TURN server URL
    turn_username?: string;
    turn_password?: string;
  };
  /**
   * Faint horizontal scanlines over the camera's tile (never in fullscreen),
   * like a security monitor. Off unless ticked in the camera's settings.
   */
  scanlines?: boolean;
  enabled: boolean;
  position: number;
  created_at: string;
  /**
   * Room this feed also appears in on /home-automation, above that room's
   * device tiles. Absent or null keeps the camera on /cameras only, which is
   * where every camera appears regardless. Cameras live in the `cameras`
   * settings JSON rather than a table, so this is a plain id with no FK: a
   * room_id whose room has been deleted simply matches no room and the feed
   * drops back to /cameras only.
   */
  room_id?: string | null;
  /**
   * The Home Assistant doorbell that puts this camera on the wall displays:
   * a `binary_sensor.`, `event.`, `button.` or `input_button.` entity id.
   * Tiedenwerk never listens to Home Assistant; the Tiedenwerk integration reads
   * this from `GET /api/integration/v1/cameras` and calls `show_camera` when
   * it rings. One bell shows at most one camera (checkCameraDoorbells).
   */
  doorbell_entity_id?: string | null;
}

export interface CameraSettings {
  cameras: CameraConfig[];
}
