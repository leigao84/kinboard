"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useSaveMediaPlayer } from "@/hooks/use-media-players";
import { useRooms } from "@/hooks/use-rooms-table";
import { useFamilyStore } from "@/stores/family-store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { SettingsLoadGate } from "@/components/settings/settings-load-gate";
import type { MediaPlayer } from "@/types/database";

const path = "/api/media-players/music-assistant";
type Speaker = { server_id: string; id: string; name: string };
type Config = { player_id: string; room_id?: string; mcp?: boolean };
/** What the server says is wrong (api/media-players/music-assistant), in words. */
const PROBLEMS = {
  address_invalid: "addressInvalid",
  token_missing: "tokenMissing",
  token_refused: "tokenRefused",
  unreachable: "serverUnreachable",
} as const;
type Problem = (typeof PROBLEMS)[keyof typeof PROBLEMS] | "commandFailed";

export function PlayerAccess({ player }: { player: MediaPlayer }) {
  const t = useTranslations("media");
  const save = useSaveMediaPlayer();
  const rooms = useRooms();
  const config = player.config as Config;
  function change(update: Partial<Config>) {
    save.mutate(
      { id: player.id, config: { ...config, ...update } },
      { onError: () => toast.error(t("commandFailed")) },
    );
  }
  return (
    <div className="flex flex-wrap gap-3 items-center">
      <select
        aria-label={t("room")}
        className="max-w-48 min-h-11 rounded-xl border bg-background px-2"
        value={config.room_id ?? ""}
        disabled={save.isPending}
        onChange={(e) => change({ room_id: e.target.value || undefined })}
      >
        <option value="">{t("noRoom")}</option>
        {rooms.data.map((room) => (
          <option key={room.id} value={room.id}>
            {room.name}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-2 min-h-11 text-sm">
        <input
          type="checkbox"
          className="size-5 shrink-0"
          checked={!!config.mcp}
          disabled={save.isPending}
          onChange={(e) => change({ mcp: e.target.checked })}
        />
        {t("shareMcp")}
      </label>
    </div>
  );
}

export function MusicSettings({ players }: { players: MediaPlayer[] }) {
  const family = useFamilyStore((s) => s.family);
  const settings = useQuery({
    queryKey: ["music-settings", family?.id],
    enabled: !!family,
    queryFn: async () => {
      const response = await fetch(path);
      if (!response.ok) throw new Error("music settings: " + response.status);
      return (await response.json()).url as string;
    },
  });
  return (
    <Card className="grid grid-cols-[minmax(0,1fr)] gap-3 p-4">
      <h2 className="font-semibold">Music Assistant</h2>
      <SettingsLoadGate queries={[settings]}>
        <Connection players={players} saved={settings.data ?? ""} reload={settings.refetch} />
      </SettingsLoadGate>
    </Card>
  );
}

function Connection({ players, saved, reload }: { players: MediaPlayer[]; saved: string; reload: () => Promise<unknown> }) {
  const t = useTranslations("media");
  const save = useSaveMediaPlayer();
  const qc = useQueryClient();
  const [url, setUrl] = useState<string>();
  const [token, setToken] = useState("");
  const [found, setFound] = useState<Speaker[]>([]);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState("");
  const [problem, setProblem] = useState<Problem>();
  const address = url ?? saved;
  const selected = players
    .filter((p) => p.driver === "music_assistant")
    .map((p) => (p.config as Config).player_id);
  const available = found.filter((p) => !selected.includes(p.id));
  const speaker = available.find((s) => s.id === picked);
  async function connect(mode: "test" | "save" | "delete") {
    setBusy(true);
    setFound([]);
    setPicked("");
    setProblem(undefined);
    try {
      const response = await fetch(
        path,
        mode === "delete"
          ? { method: "DELETE" }
          : {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ url: address, token: token || undefined, save: mode === "save" }),
            },
      );
      const result = await response.json();
      if (!response.ok) {
        setProblem(PROBLEMS[result.error as keyof typeof PROBLEMS] ?? "commandFailed");
        return;
      }
      if (mode !== "test") {
        setUrl(result.url ?? "");
        setToken("");
        setFound(result.players ?? []);
        await reload();
        await qc.invalidateQueries({ queryKey: ["media-states"] });
      }
      toast.success(t(mode === "test" ? "connected" : mode === "save" ? "saved" : "disconnected"));
    } catch {
      setProblem("commandFailed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <label>
        {t("server")}
        <Input
          type="text"
          inputMode="url"
          autoCapitalize="none"
          spellCheck={false}
          disabled={busy}
          value={address}
          placeholder="http://music-assistant.local:8095"
          onChange={(e) => {
            setUrl(e.target.value);
            setFound([]);
            setToken("");
            setProblem(undefined);
          }}
        />
      </label>
      <div>
        <label>
          {t("token")}
          <Input
            type="password"
            autoComplete="new-password"
            aria-describedby="music-token-hint"
            value={token}
            disabled={busy}
            placeholder={saved && saved === address ? "••••••••" : ""}
            onChange={(e) => {
              setToken(e.target.value);
              setFound([]);
              setProblem(undefined);
            }}
          />
        </label>
        <p id="music-token-hint" className="mt-1 text-sm text-muted-foreground">
          {t("tokenHint")}
        </p>
      </div>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {t(problem)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={!address || busy} onClick={() => connect("test")}>
          {t("checkConnection")}
        </Button>
        <Button className="h-auto min-h-11 whitespace-normal" disabled={!address || busy} onClick={() => connect("save")}>
          {t("discover")}
        </Button>
        {saved && (
          <ConfirmDestructive
            title={t("disconnectTitle")}
            description={t("disconnectBody")}
            confirmLabel={t("disconnect")}
            onConfirm={() => void connect("delete")}
          >
            <Button variant="ghost" disabled={busy}>
              {t("disconnect")}
            </Button>
          </ConfirmDestructive>
        )}
      </div>
      {found.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
          <select
            className="w-full min-w-0 min-h-11 rounded-xl border bg-background px-2"
            aria-label={t("pickEntity")}
            value={picked}
            onChange={(e) => setPicked(e.target.value)}
          >
            <option value="">{t("pickEntity")}</option>
            {available.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <Button
            disabled={!speaker || save.isPending}
            onClick={() =>
              speaker &&
              save.mutate(
                {
                  driver: "music_assistant",
                  nickname: speaker.name,
                  position: players.length,
                  config: { player_id: speaker.id, server_id: speaker.server_id },
                },
                {
                  onSuccess: () => setPicked(""),
                  onError: () => {
                    toast.error(t("commandFailed"));
                    // Another screen may have added it a moment ago.
                    void qc.invalidateQueries({ queryKey: ["media-players"] });
                  },
                },
              )
            }
          >
            {t("addPlayer")}
          </Button>
        </div>
      )}
    </>
  );
}
