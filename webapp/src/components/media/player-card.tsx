"use client";

import { useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ListMusic, Music, Pause, Play, Power, SkipBack, SkipForward, Speaker, Square, Volume2, VolumeX } from "lucide-react";
import { MediaBrowseSheet, MusicPicker, SpeakersDialog } from "./on-demand";
import { Artwork } from "./artwork";
import { artworkSrc } from "./artwork-src";
import { PlayingHeart } from "./playing-heart";
import { RepeatButton, ShuffleButton } from "./player-order";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { clock, interpolatedPosition, KNOB } from "./progress";
import { usePlayerControls } from "@/hooks/use-player-controls";
import type { Capability, MediaPlayerState } from "@/plugins/media/types";
import type { MediaPlayer } from "@/types/database";

/**
 * One media player: cover, song, progress and its controls, with the choice of
 * music and of speakers below.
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
  state: reported,
  familyId,
  onDialog,
  compact = false,
}: {
  player: MediaPlayer;
  state: MediaPlayerState;
  familyId: string;
  /** Somebody is choosing music or speakers: whoever shows the card keeps it meanwhile. */
  onDialog?: (open: boolean) => void;
  /** Low while nothing plays: what it is, play and the choice of music. The dialogs stay open through the change. */
  compact?: boolean;
}) {
  const t = useTranslations("media");
  const format = useFormatter();
  const { shown: state, send, failed } = usePlayerControls(player, reported);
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
  const [dialog, setDialog] = useState<"music" | "speakers" | null>(null);
  const show = (which: "music" | "speakers") => (open: boolean) => {
    setDialog(open ? which : null);
    onDialog?.(open);
  };
  const isUnavailable = state.status === "unavailable";
  const active = state.status === "playing" || state.status === "paused";
  const low = compact && !active;
  const position = interpolatedPosition(state, now);
  const shownPosition = seek ?? position;

  const artwork = state.artworkUrl ? artworkSrc(player.id, familyId, state.artworkUrl) : null;

  const volumePercent = Math.round((state.volume ?? 0) * 100);
  const displayVolume = localVolume ?? (state.muted ? 0 : volumePercent);
  const volumeText = format.number(Math.round(displayVolume) / 100, { style: "percent" });

  const native = player.driver === "music_assistant";
  const together = state.group?.members.length ?? 0;
  const speakers = can("group") || can("transfer") || can("ungroup") || together > 1;
  // A speaker that only knows stopping gets it in the place of the pause.
  const onlyStop = can("stop") && !can("transport");
  const round = "size-11 [&_svg]:size-[1.375rem]";
  const wide = "h-auto min-h-[2.875rem] flex-1 whitespace-normal rounded-xl px-2 text-[0.9375rem] font-semibold leading-tight [&_svg]:size-[1.125rem]";

  return (
    <div
      className={`flex min-w-0 flex-col gap-3.5 rounded-2xl border border-border bg-card p-4 elev-sm transition-opacity ${
        isUnavailable ? "border-dashed" : ""
      }`}
    >
      <div className="flex items-center gap-3.5">
        <Artwork src={artwork} className={`${low ? "size-14" : "size-[5.25rem]"} shrink-0 rounded-[0.875rem] object-cover`}>
          <Music
            className={`${low ? "size-14 p-4" : "size-[5.25rem] p-7"} shrink-0 rounded-[0.875rem] bg-primary/[0.08] text-primary-strong`}
            aria-hidden="true"
          />
        </Artwork>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 break-words font-display text-lg font-semibold leading-tight">{player.nickname}</p>
          {state.room && state.room !== player.nickname && (
            <p className="truncate text-xs text-muted-foreground">{state.room}</p>
          )}
          <p className="line-clamp-2 leading-snug [overflow-wrap:anywhere]">
            {isUnavailable
              ? t("unavailable")
              : state.status === "off"
                ? t("off")
                : low
                  ? t("nothingPlaying")
                  : (state.title ?? t("nothingPlaying"))}
          </p>
          {!isUnavailable && (low ? state.title : state.artist) && (
            <p className="truncate text-sm text-muted-foreground">{low ? state.title : state.artist}</p>
          )}
        </div>
        <div className={`-ml-3 flex text-muted-foreground ${low ? "items-center" : "self-start"}`}>
          {!low && <PlayingHeart playerId={player.id} state={state} />}
          {/* On a player reporting `off` it is the only control that does
              anything, and it is what the rest depend on. */}
          {can("power") && (
            <Button
              variant="ghost"
              size="icon"
              className="[&_svg]:size-5"
              aria-label={state.status === "off" ? t("turnOn") : t("turnOff")}
              onClick={() => send({ kind: "power", on: state.status === "off" })}
            >
              <Power aria-hidden="true" />
            </Button>
          )}
          {low && can("transport") && (
            <Button
              variant="default"
              size="icon"
              className="ml-1 size-12 rounded-full [&_svg]:size-5"
              aria-label={t("playPause")}
              onClick={() => send({ kind: "playPause" })}
            >
              <Play aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {!isUnavailable && shownPosition !== undefined && state.duration !== undefined && (
        <div className="flex items-center gap-3 text-sm tabular-nums text-muted-foreground">
          <span>{clock(shownPosition)}</span>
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
              className={`-my-3.5 min-h-11 flex-1 cursor-pointer ${KNOB}`}
              onValueChange={([value]) => setSeek(value)}
              onValueCommit={([value]) =>
                void send({ kind: "seek", position: value }).then(() => setSeek(null))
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
          <span>{clock(state.duration)}</span>
        </div>
      )}

      {!low && (can("transport") || onlyStop || can("next") || can("previous") || can("shuffle") || can("repeat")) && (
        <div className="flex items-center justify-center gap-2.5">
          <ShuffleButton state={state} send={send} />
          {can("previous") && (
            <Button variant="ghost" size="icon" className={round} aria-label={t("previous")} onClick={() => send({ kind: "previous" })}>
              <SkipBack aria-hidden="true" />
            </Button>
          )}
          {(can("transport") || onlyStop) && (
            <Button
              variant="default"
              size="icon"
              className="size-[3.75rem] rounded-full [&_svg]:size-6"
              aria-label={onlyStop ? t("stop") : t("playPause")}
              onClick={() => send({ kind: onlyStop ? "stop" : "playPause" })}
            >
              {onlyStop ? <Square aria-hidden="true" /> : state.status === "playing" ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
            </Button>
          )}
          {can("next") && (
            <Button variant="ghost" size="icon" className={round} aria-label={t("next")} onClick={() => send({ kind: "next" })}>
              <SkipForward aria-hidden="true" />
            </Button>
          )}
          <RepeatButton state={state} send={send} />
        </div>
      )}

      {!low && (can("volume") || can("mute")) && (
        <div className="-my-1.5 flex items-center gap-2 text-muted-foreground">
          {can("mute") ? (
            <Button
              variant="ghost"
              size="icon"
              className="-ml-3 shrink-0 [&_svg]:size-5"
              aria-label={state.muted ? t("unmute") : t("mute")}
              onClick={() => send({ kind: "setMuted", muted: !state.muted })}
            >
              {state.muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
            </Button>
          ) : (
            <Volume2 className="mr-1 size-5 shrink-0" aria-hidden="true" />
          )}
          {can("volume") && (
            <>
              <Slider
                aria-label={t("volume")}
                aria-valuetext={volumeText}
                value={[displayVolume]}
                min={0}
                max={100}
                step={5}
                onValueChange={(v) => setLocalVolume(v[0])}
                onValueCommit={(v) => {
                  setLocalVolume(null);
                  send({ kind: "setVolume", volume: v[0] / 100 });
                }}
                className={`min-h-[44px] flex-1 cursor-pointer ${KNOB}`}
              />
              <span className="w-12 shrink-0 text-right text-sm tabular-nums">{volumeText}</span>
            </>
          )}
        </div>
      )}

      {(can("browse") || (speakers && !low)) && (
        <div className="flex gap-2">
          {can("browse") && (
            <Button variant={active || (low && can("transport")) ? "outline" : "default"} className={wide} onClick={() => show("music")(true)}>
              <ListMusic aria-hidden="true" />
              {native ? t("chooseMusic") : t("browse")}
            </Button>
          )}
          {speakers && !low && (
            <Button variant="outline" className={wide} onClick={() => show("speakers")(true)}>
              <Speaker aria-hidden="true" />
              {together > 1 ? t("speakerCount", { count: together }) : t("speakers")}
            </Button>
          )}
        </div>
      )}
      {state.partialGroup && <p className="text-xs text-muted-foreground">{t("partialGroup")}</p>}
      {!low && can("sources") && state.sourceList && state.sourceList.length > 0 && (
        <select
          className="min-h-[44px] w-full min-w-0 rounded-xl border border-border bg-background px-2 py-2 text-sm"
          aria-label={t("source")}
          value={state.source ?? ""}
          onChange={(e) => send({ kind: "selectSource", source: e.target.value })}
        >
          {state.sourceList.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      )}

      {failed && <p className="text-xs text-destructive">{t("commandFailed")}</p>}

      {/* Open, they stay and say what is wrong when the speaker or the server goes away. */}
      {(can("browse") || dialog === "music") &&
        (native ? (
          <MusicPicker
            player={player}
            familyId={familyId}
            state={state}
            send={send}
            open={dialog === "music"}
            onOpenChange={show("music")}
          />
        ) : (
          <MediaBrowseSheet
            player={player}
            familyId={familyId}
            open={dialog === "music"}
            onOpenChange={show("music")}
            onPlay={(node) => {
              show("music")(false);
              send({ kind: "playMedia", contentId: node.id, contentType: node.type });
            }}
          />
        ))}
      {(speakers || dialog === "speakers") && (
        <SpeakersDialog player={player} open={dialog === "speakers"} onOpenChange={show("speakers")} />
      )}
    </div>
  );
}
