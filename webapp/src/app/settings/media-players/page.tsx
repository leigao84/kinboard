"use client";

import { useState } from "react";
import { MusicSettings, PlayerAccess } from "./music-assistant";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Music, Plus } from "lucide-react";
import { useHomeAssistantEntities, useHomeAssistantStatus } from "@/hooks/use-home-assistant";
import {
  useMediaPlayers,
  useSaveMediaPlayer,
  useDeleteMediaPlayer,
} from "@/hooks/use-media-players";
import { entityIdOf } from "@/hooks/use-media-player-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/page-header";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { SettingsLoadGate } from "@/components/settings/settings-load-gate";

export default function MediaPlayersSettingsPage() {
  const t = useTranslations("media");
  const playersQuery = useMediaPlayers();
  const { data: players = [] } = playersQuery;
  const haStatusQuery = useHomeAssistantStatus();
  // One tap asks again for both, instead of one error coming up behind the other.
  const retryBoth = () => {
    void playersQuery.refetch();
    if (haStatusQuery.isError) void haStatusQuery.refetch();
  };
  const { data: haStatus } = haStatusQuery;
  const haConnected = !!haStatus?.url && !!haStatus?.access_token;
  const { data: entities = [] } = useHomeAssistantEntities("media_player", haConnected);
  const save = useSaveMediaPlayer();
  const remove = useDeleteMediaPlayer();
  const [picked, setPicked] = useState("");

  // entityIdOf comes from Task 6 — the same reader the state hook uses, so the
  // two cannot disagree about where a row's entity id lives.
  const alreadyAdded = new Set(players.map(entityIdOf));
  const available = entities.filter((e) => !alreadyAdded.has(e.entity_id));

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
      <div className="relative z-10 max-w-3xl mx-auto flex flex-col gap-5 [overflow-wrap:anywhere] [&_h1]:whitespace-normal max-[400px]:[&_h1]:text-lg">
        <PageHeader icon={Music} title={t("settingsTitle")} subtitle={t("settingsDescription")} />

        <Card className="p-3 sm:p-5">
          <SettingsLoadGate queries={[{ ...playersQuery, refetch: retryBoth }]}>
            <ul className="mb-5 flex flex-col gap-3 empty:hidden">
              {players.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center gap-2 rounded-xl border border-border/70 bg-muted/30 p-3"
                >
                  <Music className="size-9 shrink-0 rounded-xl bg-primary/10 p-2 text-primary" aria-hidden="true" />
                  <span id={`player-name-${p.id}`} className="min-w-0 flex-1 basis-32 font-semibold">{p.nickname}</span>
                  {p.driver === "music_assistant" && <PlayerAccess player={p} />}
                  <ConfirmDestructive
                    title={t("removeDialogTitle")}
                    description={t("confirmRemove", { name: p.nickname })}
                    pending={remove.isPending}
                    onConfirm={async () => {
                      try {
                        await remove.mutateAsync(p.id);
                      } catch {
                        // The dialog closes either way, so without this a
                        // failed DELETE looked exactly like a successful one.
                        toast.error(t("removeFailed"));
                      }
                    }}
                  >
                    <Button
                      variant="ghost"
                      aria-describedby={`player-name-${p.id}`}
                      className="ml-auto min-h-11 text-destructive hover:text-destructive"
                    >
                      {t("remove")}
                    </Button>
                  </ConfirmDestructive>
                </li>
              ))}
            </ul>

            {players.length === 0 && (
              <div className="mb-6 rounded-xl border border-border bg-background/50 p-4 text-center">
                <p className="font-medium">{t("noPlayers")}</p>
                <p className="mt-1 text-sm text-muted-foreground">{t("noPlayersHint")}</p>
              </div>
            )}

            <h2 className="mb-2 font-semibold">Home Assistant</h2>
            <SettingsLoadGate queries={[haStatusQuery]}>
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                <select
                  className="min-h-11 w-full min-w-0 rounded-xl border border-border bg-background px-3 text-sm"
                  aria-label={t("pickEntity")}
                  disabled={save.isPending}
                  value={picked}
                  onChange={(e) => setPicked(e.target.value)}
                >
                  <option value="">{t("pickEntity")}</option>
                  {available.map((e) => (
                    <option key={e.entity_id} value={e.entity_id}>
                      {String(e.attributes?.friendly_name ?? e.entity_id)}
                    </option>
                  ))}
                </select>
                <Button
                  className="h-auto min-h-11 whitespace-normal"
                  disabled={!picked || save.isPending}
                  onClick={() => {
                    const entity = entities.find((e) => e.entity_id === picked);
                    save.mutate({
                      driver: "home_assistant",
                      nickname: String(entity?.attributes?.friendly_name ?? picked),
                      position: players.length,
                      config: { entity_id: picked },
                    }, {
                      onSuccess: () => setPicked(""),
                      onError: () => toast.error(t("commandFailed")),
                    });
                  }}
                >
                  <Plus className="size-4" aria-hidden="true" />
                  {t("addPlayer")}
                </Button>
              </div>
            </SettingsLoadGate>
          </SettingsLoadGate>
        </Card>
        <MusicSettings players={players} />
      </div>
    </main>
  );
}
