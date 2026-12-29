"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Bomb, Brain, Hash, Puzzle, Spade, Type } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/type-scale";
import { useGamesAccess } from "./use-hidden-games";
import type { GameId } from "./catalog";
import "./games.css";

const GAME_ICONS: Record<GameId, LucideIcon> = {
  jigsaw: Puzzle,
  minesweeper: Bomb,
  sudoku: Hash,
  words: Type,
  trivia: Brain,
  solitaire: Spade,
};

/**
 * The chrome every game page wears: the app's own page header, with a
 * back button to the hub (the board's nav stays on screen too, so nobody
 * is stranded mid-game) and the game's name, translated like the rest of
 * the plugin. The same header, inset and back button as every other page.
 *
 * A game the family switched off (Settings → Games, #282) is not played by
 * a typed or bookmarked address either: the page says so and leads back to
 * the shelf. Nor is any game while Games is switched off under Settings →
 * Plugins: the page says so and leads Home. The game is not mounted until
 * both choices have loaded, so it never flashes up and vanishes.
 */
export function GameShell({ gameId, children }: { gameId: GameId; children: ReactNode }) {
  const t = useTranslations("games");
  const Icon = GAME_ICONS[gameId];
  const { hidden, ready, pluginOn } = useGamesAccess();
  const isHidden = hidden.includes(gameId);

  return (
    <main id="main-content" className="no-press min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
      <div className="relative z-10 mx-auto max-w-5xl space-y-4">
        <PageHeader
          icon={Icon}
          title={t(`${gameId}.name`)}
          backHref="/games"
          backLabel={t("backToGames")}
        />
        {!ready ? null : !pluginOn ? (
          <GamesOffNotice />
        ) : isHidden ? (
          <div className="rounded-2xl border border-border/70 bg-card p-6 text-center" data-testid="game-hidden">
            <p className={TYPE.notice}>{t("hiddenTitle")}</p>
            <p className={`mt-1 ${TYPE.meta}`}>{t("hiddenHint")}</p>
            <Button asChild variant="outline" className="mt-4">
              <Link href="/games" data-way-back="">{t("backToGames")}</Link>
            </Button>
          </div>
        ) : (
          children
        )}
      </div>
    </main>
  );
}

/** Games switched off for the family under Settings → Plugins: no shelf and no game. */
export function GamesOffNotice() {
  const t = useTranslations("games");
  return (
    <div className="rounded-2xl border border-border/70 bg-card p-6 text-center" data-testid="games-off">
      <p className={TYPE.notice}>{t("offTitle")}</p>
      <p className={`mt-1 ${TYPE.meta}`}>{t("offHint")}</p>
      <Button asChild variant="outline" className="mt-4">
        <Link href="/" data-way-back="">{t("backHome")}</Link>
      </Button>
    </div>
  );
}
