/**
 * Which screens show which layout, as far as the settings can tell: each
 * screen's layout is resolved (resolveLayout) for the size it last reported.
 * A screen that reported no size counts only for its own layout, as
 * assigned; it is not counted for a default, since which one applies
 * depends on how it is turned.
 */
import { gridFor } from "./grid";
import { homeArea } from "./home-area";
import { rescaleItems } from "./rescale";
import { resolveLayout } from "./resolve";
import type { HomeLayoutItem, Layout, LayoutDefaults, LayoutItem } from "./types";
import { knownWidgetItems } from "./widgets";

/** The parts of a device the resolution needs. */
export interface UsageDevice {
  id: string;
  name: string;
  is_kiosk: boolean | null;
  layout_id: string | null;
  screen: { viewportWidth: number; viewportHeight: number } | null;
}

export interface LayoutUse<D extends UsageDevice = UsageDevice> {
  /** Screens showing it as their own layout. */
  assigned: D[];
  /** Wall screens showing it as the default for the way they are turned. */
  viaDefault: D[];
}

const viewportOf = (d: UsageDevice) =>
  d.screen ? { width: Math.round(d.screen.viewportWidth), height: Math.round(d.screen.viewportHeight) } : null;

/** The layout a device shows at its reported size; undefined when it reported none. */
export function runningLayout(device: UsageDevice, layouts: Layout[], defaults: LayoutDefaults): Layout | null | undefined {
  const viewport = viewportOf(device);
  if (!viewport) return undefined;
  return resolveLayout({ device, layouts, defaults, viewport });
}

/**
 * What a layout leaves out on a screen of this size, on each face, as the
 * screen itself works it out (use-active-layout.ts); null when that screen
 * has no grid and draws no layout at all.
 */
export function leftOut(
  layout: Pick<Layout, "width" | "height" | "screensaver" | "home">,
  screen: { width: number; height: number },
): { screensaver: LayoutItem[]; home: HomeLayoutItem[] } | null {
  const from = gridFor(layout.width, layout.height);
  const to = gridFor(screen.width, screen.height);
  if (!from || !to) return null;
  const saver = knownWidgetItems(layout.screensaver);
  const gone = new Set(rescaleItems(saver, from, to).dropped);
  // Home's grid is the screen less the navigation bar.
  const fromHome = homeArea(layout.width, layout.height);
  const toHome = homeArea(screen.width, screen.height);
  const a = gridFor(fromHome.width, fromHome.height);
  const b = gridFor(toHome.width, toHome.height);
  const home = knownWidgetItems(layout.home, "home");
  const goneHome = new Set(a && b ? rescaleItems(home, a, b, "home").dropped : []);
  return { screensaver: saver.filter((i) => gone.has(i.id)), home: home.filter((i) => goneHome.has(i.id)) };
}

/** For every layout of the family, the screens showing it (empty lists for one nobody sees). */
export function layoutUsage<D extends UsageDevice>(devices: D[], layouts: Layout[], defaults: LayoutDefaults): Map<string, LayoutUse<D>> {
  const usage = new Map<string, LayoutUse<D>>(layouts.map((l) => [l.id, { assigned: [], viaDefault: [] }]));
  for (const d of devices) {
    const running = runningLayout(d, layouts, defaults);
    if (running === undefined) {
      if (d.layout_id) usage.get(d.layout_id)?.assigned.push(d);
      continue;
    }
    if (!running) continue;
    const use = usage.get(running.id);
    if (!use) continue;
    if (running.id === d.layout_id) use.assigned.push(d);
    else use.viaDefault.push(d);
  }
  return usage;
}

/**
 * What a screen showing `layoutId` shows once that layout is deleted: another
 * layout (the default for the way it is turned), or null for the built-in
 * screensaver. A screen with no reported size is taken as turned the way the
 * deleted layout is.
 */
export function fallbackAfterDelete(device: UsageDevice, layoutId: string, layouts: Layout[], defaults: LayoutDefaults): Layout | null {
  const gone = layouts.find((l) => l.id === layoutId);
  const rest = layouts.filter((l) => l.id !== layoutId);
  const cleared: LayoutDefaults = {
    portrait: defaults.portrait === layoutId ? null : defaults.portrait,
    landscape: defaults.landscape === layoutId ? null : defaults.landscape,
  };
  const left = { ...device, layout_id: device.layout_id === layoutId ? null : device.layout_id };
  const viewport = viewportOf(device) ?? (gone ? { width: gone.width, height: gone.height } : null);
  if (!viewport) return null;
  return resolveLayout({ device: left, layouts: rest, defaults: cleared, viewport });
}
