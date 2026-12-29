"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Music, Settings } from "lucide-react";
import { useFamilyStore } from "@/stores/family-store";
import { useMediaPlayers } from "@/hooks/use-media-players";
import { useMediaPlayerStates } from "@/hooks/use-media-player-state";
import { PlayerCard } from "@/components/media/player-card";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Card } from "@/components/ui/card";

export default function MediaPage() {
  const t = useTranslations("media");
  const router = useRouter();
  const tCommon = useTranslations("common");
  const { family } = useFamilyStore();
  const { data: players = [], isPending, isError, refetch } = useMediaPlayers();
  const states = useMediaPlayerStates(players);

  return (
    <main
      id="main-content"
      className="min-h-page p-4 md:p-8 relative safe-area-inset"
    >
      <div className="page-gradient" />
      <div className="relative z-10 max-w-7xl mx-auto flex flex-col gap-6">
        <PageHeader
          backHref="/"
          icon={Music}
          title={t("title")}
          actions={players.length > 0 && (
            <Button asChild size="sm" variant="outline" className="min-h-11 gap-2 rounded-full">
              <Link href="/settings/media-players"><Settings className="size-4" aria-hidden="true" />{tCommon("settings")}</Link>
            </Button>
          )}
        />
        {isPending ? (
          <Skeleton className="h-44 rounded-2xl" aria-busy="true" />
        ) : isError && !players.length ? (
          <ErrorState onRetry={() => void refetch()} />
        ) : players.length === 0 ? (
          <EmptyState
            icon={Music}
            title={t("noPlayers")}
            description={t("noPlayersHint")}
            action={{ label: t("addPlayer"), onClick: () => router.push("/settings/media-players") }}
          />
        ) : (
          <>
            {players.every(p => states[p.id]?.status === "unavailable") && (
              <Card className="flex flex-wrap items-center justify-between gap-3 p-4" role="status">
                <p>{t("offlinePlayers")}</p>
                <Button asChild variant="outline" className="min-h-11 rounded-xl"><Link href={players.some(p => p.driver === "music_assistant") ? "/settings/media-players" : "/settings/homeassistant"}>{t("checkConnection")}</Link></Button>
              </Card>
            )}
            <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {family && players.map((p) => (
                <PlayerCard key={p.id} player={p} state={states[p.id]} familyId={family.id} />
              ))}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
