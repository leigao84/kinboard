import { Gamepad2 } from "lucide-react";
import type { SurfacePlugin } from "../types";
import { useIsPluginEnabled } from "@/hooks/use-enabled-plugins";
import { useHiddenGames } from "./use-hidden-games";
import { GAMES } from "./catalog";

/**
 * The games shelf.
 *
 * The nav button opens a hub of games that ship with the app (jigsaw,
 * minesweeper, sudoku, a word game, trivia, solitaire) and run on the
 * device — nothing is framed and nothing is fetched from outside, so
 * nobody is stranded on an external page with no way back. The plugin
 * holds no data, so it is visible whenever it is enabled.
 *
 * It ships switched off (defaultEnabled: false): games are an extra,
 * not part of the board's job, so a family turns them on under
 * Settings → Plugins. A family that already saved a choice — on or
 * off — keeps it; the default only speaks for families that never
 * touched the switch.
 *
 * Its "own data" is how many games the family keeps on the shelf
 * (Settings → Games, #282): with every game switched off the Games button
 * leaves the navigation, rather than opening an empty shelf.
 */
export const gamesPlugin: SurfacePlugin = {
  id: "games",
  defaultEnabled: false,
  navItem: {
    href: "/games",
    icon: Gamepad2,
    labelKey: "games",
    order: 180,
    overview: { group: "leisure", order: 30 },
  },
  settings: {
    category: "connections",
    order: 60,
    labelKey: "settings.itemGamesLabel",
    descriptionKey: "settings.itemGamesDescription",
    sections: [
      { anchor: "library", labelKey: "settings.games.libraryHeading", descriptionKey: "settings.games.libraryHint" },
    ],
  },
  // Shown while the choice loads (no flicker); hidden only once it says none.
  isNavVisible: (ctx) => ctx.ownDataCount !== 0,
  useOwnDataCount: useShownGameCount,
};

/** How many games are on the shelf; fetched only while Games is switched on. */
function useShownGameCount(): { count: number | undefined; loading: boolean } {
  const enabled = useIsPluginEnabled("games", false);
  const { hidden, ready } = useHiddenGames({ enabled });
  if (!enabled || !ready) return { count: undefined, loading: enabled && !ready };
  return { count: GAMES.length - hidden.length, loading: false };
}
