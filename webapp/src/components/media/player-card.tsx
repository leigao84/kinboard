"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Music, ListMusic, Pause, Play, Power, SkipBack, SkipForward, Volume2, VolumeX } from "lucide-react";
import { MediaBrowseSheet } from "./on-demand";
import { Artwork } from "./artwork";
import { TargetMenu } from "./target-menu";
import { artworkSrc } from "./artwork-src";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { interpolatedPosition } from "./progress";
import { useMediaCommand } from "@/hooks/use-media-player-state";
import type { Capability, MediaPlayerState } from "@/plugins/media/types";
import type { MediaPlayer } from "@/types/database";

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/**
 * One media player: artwork, track, progress and its controls.
 *
 * Every control below is gated on `state.capabilities` — never on the driver
 * or the device model — so a player that cannot skip does not grow a skip
 * button. `stateFromHaEntity` (plugins/media/drivers/home-assistant.ts)
 * already collapses capabilities to `[]` when the player is unavailable, so
 * that one guard is what makes every control disappear together; this
 * component only needs to dim the card and swap the subtitle for "Not
 * reachable" — it must not render as an error.
 */
export function PlayerCard({
  player,
  state,
  familyId,
}: {
  player: MediaPlayer;
  state: MediaPlayerState;
  familyId: string;
}) {
  const t = useTranslations("media");
  const { run, isPending } = useMediaCommand();
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => new Date());
  // Radix Slider's own drag position, shown in place of `state.volume` while
  // the thumb is moving so a slow poll can't fight the finger on it,
  // committed on release rather than on every step.
  const [seek, setSeek] = useState<number | null>(null);
  const [localVolume, setLocalVolume] = useState<number | null>(null);

  // Only the clock ticks; the position comes from arithmetic, not a request.
  useEffect(() => {
    if (state.status !== "playing") return;
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, [state.status]);

  const can = (c: Capability) => state.capabilities.includes(c);
  const [browseOpen, setBrowseOpen] = useState(false);
  const isUnavailable = state.status === "unavailable";
  const position = interpolatedPosition(state, now);
  const shownPosition = seek ?? position;

  const send = async (fn: () => Promise<void>) => {
    setFailed(false);
    try {
      await fn();
    } catch {
      // Quiet: a wall display must not raise a modal nobody is standing at.
      setFailed(true);
    }
  };

  const artwork = state.artworkUrl ? artworkSrc(player.id, familyId, state.artworkUrl) : null;

  const volumePercent = Math.round((state.volume ?? 0) * 100);
  const displayVolume = state.muted ? 0 : (localVolume ?? volumePercent);

  return (
    <div
      className={`flex min-w-0 flex-col gap-4 rounded-2xl border border-border bg-card p-4 elev-sm transition-opacity ${
        isUnavailable ? "border-dashed" : ""
      }`}
    >
      <div className="flex items-center gap-3">
        <Artwork src={artwork} className="size-16 shrink-0 rounded-xl object-cover">
          <Music className="size-16 shrink-0 rounded-xl bg-primary/10 p-4 text-primary" aria-hidden="true" />
        </Artwork>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 break-words font-display font-semibold">{player.nickname}</p>
          {state.room && state.room !== player.nickname && (
            <p className="truncate text-xs text-muted-foreground">{state.room}</p>
          )}
          <p className="line-clamp-2 [overflow-wrap:anywhere] text-sm text-muted-foreground">
            {isUnavailable
              ? t("unavailable")
              : state.status === "off"
                ? t("off")
                : (state.title ?? t("nothingPlaying"))}
          </p>
          {!isUnavailable && state.artist && (
            <p className="truncate text-xs text-muted-foreground">{state.artist}</p>
          )}
        </div>
      </div>

      {!isUnavailable && shownPosition !== undefined && state.duration !== undefined && (
        <div className="flex items-center gap-2 text-2xs tabular-nums text-muted-foreground">
          <span>{fmt(shownPosition)}</span>
          {can("seek") ? (
            // As high as a finger, in the space of the bar it replaces.
            <Slider
              aria-label={t("seek")}
              aria-valuetext={t("seekValue", {
                minutes: Math.floor(shownPosition / 60),
                seconds: Math.floor(shownPosition % 60),
              })}
              min={0}
              max={Math.floor(state.duration)}
              step={5}
              value={[Math.floor(shownPosition)]}
              className="-my-3.5 min-h-11 flex-1 cursor-pointer"
              onValueChange={([value]) => setSeek(value)}
              onValueCommit={([value]) =>
                void send(() => run(player, { kind: "seek", position: value })).then(() => setSeek(null))
              }
            />
          ) : (
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary"
                style={{ width: `${Math.min(100, (shownPosition / state.duration) * 100)}%` }}
              />
            </div>
          )}
          <span>{fmt(state.duration)}</span>
        </div>
      )}

      {(can("power") ||
        can("transport") ||
        can("next") ||
        can("previous") ||
        can("mute") ||
        can("browse")) && (
        <div className="flex flex-wrap items-center justify-center gap-1">
          {/* Power first: on a player reporting `off` it is the only control
              that does anything, and it is what the rest depend on. */}
          {can("power") && (
            <Button
              variant="ghost"
              size="icon"
              className="min-h-[44px] min-w-[44px]"
              aria-label={state.status === "off" ? t("turnOn") : t("turnOff")}
              disabled={isPending}
              onClick={() => send(() => run(player, { kind: "power", on: state.status === "off" }))}
            >
              <Power className={`size-5 ${state.status === "off" ? "" : "text-primary"}`} />
            </Button>
          )}
          {can("previous") && (
            <Button
              variant="ghost"
              size="icon"
              className="min-h-[44px] min-w-[44px]"
              aria-label={t("previous")}
              disabled={isPending}
              onClick={() => send(() => run(player, { kind: "previous" }))}
            >
              <SkipBack className="size-5" />
            </Button>
          )}
          {can("transport") && (
            <>
              <Button
                variant="default"
                size="icon"
                className="min-h-[44px] min-w-[44px] rounded-full"
                aria-label={t("playPause")}
                disabled={isPending}
                onClick={() => send(() => run(player, { kind: "playPause" }))}
              >
                {state.status === "playing" ? <Pause className="size-5" /> : <Play className="size-5" />}
              </Button>
            </>
          )}
          {can("next") && (
            <Button
              variant="ghost"
              size="icon"
              className="min-h-[44px] min-w-[44px]"
              aria-label={t("next")}
              disabled={isPending}
              onClick={() => send(() => run(player, { kind: "next" }))}
            >
              <SkipForward className="size-5" />
            </Button>
          )}
          {can("browse") && (
            <Button
              variant="ghost"
              size="icon"
              className="min-h-[44px] min-w-[44px]"
              aria-label={t("browse")}
              onClick={() => setBrowseOpen(true)}
            >
              <ListMusic className="size-5" />
            </Button>
          )}
          {can("mute") && (
            <Button
              variant="ghost"
              size="icon"
              className="min-h-[44px] min-w-[44px]"
              aria-label={state.muted ? t("unmute") : t("mute")}
              disabled={isPending}
              onClick={() => send(() => run(player, { kind: "setMuted", muted: !state.muted }))}
            >
              {state.muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
            </Button>
          )}
        </div>
      )}

      {can("volume") && (
        <div className="flex items-center gap-2 px-1">
          <Slider
            aria-label={t("volume")}
            aria-valuetext={`${Math.round(displayVolume)}%`}
            value={[displayVolume]}
            min={0}
            max={100}
            step={5}
            disabled={isPending || state.muted}
            onValueChange={(v) => setLocalVolume(v[0])}
            onValueCommit={(v) => {
              setLocalVolume(null);
              send(() => run(player, { kind: "setVolume", volume: v[0] / 100 }));
            }}
            className="min-h-[44px] flex-1 cursor-pointer"
          />
          <span className="w-8 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
            {Math.round(displayVolume)}%
          </span>
        </div>
      )}

      <div className="flex flex-wrap gap-2 empty:hidden">
        {(["stop", "ungroup"] as const).map(
          (kind) =>
            can(kind) && (
              <Button
                key={kind}
                variant="outline"
                className="min-h-11"
                disabled={isPending}
                onClick={() => send(() => run(player, { kind }))}
              >
                {t(kind)}
              </Button>
            ),
        )}
        {(["group", "transfer"] as const).map(
          (kind) =>
            can(kind) && (
              <TargetMenu
                key={kind}
                label={t(kind)}
                targets={state.targets?.filter((target) => target[kind]) ?? []}
                disabled={isPending}
                onPick={(target) => void send(() => run(player, { kind, target }))}
              />
            ),
        )}
      </div>
      {state.partialGroup && <p className="text-xs text-muted-foreground">{t("partialGroup")}</p>}
      {can("sources") && state.sourceList && state.sourceList.length > 0 && (
        <select
          className="min-h-[44px] w-full min-w-0 rounded-xl border border-border bg-background px-2 py-2 text-sm"
          aria-label={t("source")}
          value={state.source ?? ""}
          disabled={isPending}
          onChange={(e) => send(() => run(player, { kind: "selectSource", source: e.target.value }))}
        >
          {state.sourceList.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      )}

      {failed && <p className="text-xs text-destructive">{t("commandFailed")}</p>}

      {/* Open, it stays and says what is wrong when the speaker or the server goes away. */}
      {(can("browse") || browseOpen) && (
        <MediaBrowseSheet
          player={player}
          familyId={familyId}
          open={browseOpen}
          onOpenChange={setBrowseOpen}
          onPlay={(node) => {
            setBrowseOpen(false);
            send(() => run(player, { kind: "playMedia", contentId: node.id, contentType: node.type }));
          }}
        />
      )}
    </div>
  );
}
