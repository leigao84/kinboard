"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Gamepad2 } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/type-scale";
import { shownGames } from "@/plugins/games/visibility";
import { useGamesAccess } from "@/plugins/games/use-hidden-games";
import { GamesOffNotice } from "@/plugins/games/shell";
import { GameArt, GAME_ART_BG } from "@/plugins/games/game-art";

/**
 * The games shelf (the Games plugin's surface): one card per game
 * that ships with the app. A tap opens the game on its own page,
 * so the board's navigation stays on screen throughout. Games the family
 * switched off under Settings → Games are not on it (#282), and with Games
 * switched off under Settings → Plugins there is no shelf at all.
 */
export default function GamesPage() {
  const t = useTranslations("games");
  const { hidden, ready, pluginOn } = useGamesAccess();
  const games = ready && pluginOn ? shownGames(hidden) : [];

  return (
    <main id="main-content" className="min-h-page p-4 sm:p-6 relative safe-area-inset">
      <div className="relative z-10 mx-auto max-w-5xl space-y-5">
        <PageHeader backHref="/" icon={Gamepad2} title={t("title")} />
        <p className="text-sm leading-relaxed text-muted-foreground">{t("intro")}</p>

        {ready && !pluginOn && <GamesOffNotice />}

        {ready && pluginOn && games.length === 0 && (
          // Only by a direct link: with no game left, the Games button leaves the navigation.
          <div className="rounded-2xl border border-border/70 bg-card p-6 text-center" data-testid="games-none-shown">
            <p className={TYPE.notice}>{t("noneShown")}</p>
            <p className={`mt-1 ${TYPE.meta}`}>{t("noneShownHint")}</p>
            <Button asChild variant="outline" className="mt-4">
              <Link href="/settings/games#library">{t("chooseGames")}</Link>
            </Button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {games.map((game) => (
            <Link
              key={game.id}
              href={game.href}
              className="flex flex-col overflow-hidden rounded-2xl border border-border/70 bg-card transition-colors hover:border-primary/40 hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <span className="flex h-32 sm:h-44 [&>svg]:max-h-[88%] items-center justify-center overflow-hidden" style={{ backgroundColor: GAME_ART_BG[game.id] }} aria-hidden="true">
                <GameArt id={game.id} />
              </span>
              <span className="flex flex-1 flex-col p-4 sm:p-5">
                <span className="text-lg font-semibold leading-tight">{t(`${game.id}.name`)}</span>
                <span className="mt-1 mb-4 text-sm text-muted-foreground">{t(`${game.id}.tagline`)}</span>
                <span className="mt-auto inline-flex w-fit items-center rounded-full bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground">
                  {t("play")}
                </span>
              </span>
            </Link>
          ))}
        </div>
      </div>
    </main>
  );
}
