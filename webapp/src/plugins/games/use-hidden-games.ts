"use client";

import { useSetting, useUpdateSetting } from "@/hooks/use-queries";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { isPluginEnabled, useEnabledPlugins } from "@/hooks/use-enabled-plugins";
import { parseHiddenGames } from "./visibility";
import type { GameId } from "./catalog";

/**
 * The games this family switched off (Settings → Games). `ready` is false
 * until the saved choice has loaded; a failed load counts as ready with
 * nothing hidden, so a network error never takes the shelf away.
 */
export function useHiddenGames(options: { enabled?: boolean } = {}): {
  hidden: GameId[];
  ready: boolean;
  /** The read itself, for the page that saves the whole list (SettingsLoadGate). */
  query: ReturnType<typeof useSetting<unknown>>;
} {
  const query = useSetting<unknown>(SETTINGS_KEYS.hiddenGames, [], options);
  return { hidden: parseHiddenGames(query.data), ready: !query.isPending || query.isError, query };
}

export function useUpdateHiddenGames() {
  return useUpdateSetting<GameId[]>();
}

/**
 * Whether the games can be played on this board at all: the plugin switched
 * on under Settings → Plugins (off until a family turns it on) and, for one
 * game, that game not switched off under Settings → Games. `ready` waits for
 * both saved choices; until then nothing is decided, so a game neither
 * flashes up nor flashes "off".
 */
export function useGamesAccess(): { ready: boolean; pluginOn: boolean; hidden: GameId[] } {
  const plugins = useEnabledPlugins();
  const pluginOn = isPluginEnabled(plugins.data, "games", false);
  const { hidden, ready } = useHiddenGames({ enabled: pluginOn });
  const pluginsReady = !plugins.isPending || plugins.isError;
  // A failed read of the plugin switch decides nothing either way: it keeps
  // the manifest's default (off), as the navigation does.
  return { ready: pluginsReady && (!pluginOn || ready), pluginOn, hidden };
}
