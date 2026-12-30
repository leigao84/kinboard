import type { SurfacePlugin } from "./types";
import { vehiclesPlugin } from "./vehicles";
import { energyPlugin } from "./energy";
import { camerasPlugin } from "./cameras";
import { stonksPlugin } from "./stonks";
import { pocketMoneyPlugin } from "./pocket-money";
import { photosPlugin } from "./photos";
import { mediaPlugin } from "./media";
import { gamesPlugin } from "./games";
import { videosPlugin } from "./videos";
import { notesPlugin } from "./notes";

/**
 * The registered surface plugins. Listing one here puts it in the navigation,
 * "All pages", the settings menu and search, and on /settings/plugins, which
 * shows them in this order; the others follow the manifest's own `order`.
 *
 * Its texts and a dashboard widget are still separate:
 * docs/wiki/Plugin-Development.md names what a plugin consists of.
 *
 * Every page with the navigation loads all of these, so a manifest must not
 * import a page or a component (e2e/plugin-manifests.spec.ts).
 */
export const PLUGINS: readonly SurfacePlugin[] = [
  vehiclesPlugin,
  energyPlugin,
  camerasPlugin,
  stonksPlugin,
  pocketMoneyPlugin,
  photosPlugin,
  mediaPlugin,
  gamesPlugin,
  videosPlugin,
  notesPlugin,
];

/** Look up by id; returns undefined if not registered. */
export function getPlugin(id: string): SurfacePlugin | undefined {
  return PLUGINS.find((p) => p.id === id);
}
