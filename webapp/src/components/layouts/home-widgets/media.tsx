"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ListMusic, Music, Pause, Play, Power, SkipBack, SkipForward, Volume2, VolumeX } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Artwork } from "@/components/media/artwork";
import { artworkSrc } from "@/components/media/artwork-src";
import { PlayingHeart } from "@/components/media/playing-heart";
import { RepeatButton, ShuffleButton } from "@/components/media/player-order";
import { MediaBrowseSheet, MusicPicker } from "@/components/media/on-demand";
import { PlayerChoices } from "@/components/media/player-choices";
import { clock as fmt, interpolatedPosition } from "@/components/media/progress";
import { useHomePlayer } from "@/components/media/use-home-player";
import { usePlayerControls } from "@/hooks/use-player-controls";
import type { Capability, MediaCommand, MediaPlayerState } from "@/plugins/media/types";
import type { MediaPlayer } from "@/types/database";
import type { HomeWidgetProps } from "./shared";
import { HomeCard, HomeCardHeader, HomeEmptyLine } from "./frame";
import { HomeMediaVolume } from "./media-volume";
import { TOUCH, useShrinkStep } from "./rest-shared";

interface Step {
  /** All devices, to change to another, when there are several. */
  switcher: boolean;
  artwork: boolean;
  /** Lines of text: the device, the track, the artist. */
  lines: 1 | 2 | 3;
  progress: boolean;
  /** "all": power, previous, play, next, browse, volume; "main": previous, play, next; "play": play alone. */
  controls: "all" | "main" | "play";
  /** The volume in a row of its own; without it the loudspeaker opens it in the buttons' place. */
  volume?: boolean;
  /** The heart beside the song, as on the card. */
  heart?: boolean;
  /** Shuffle and repeat around the buttons. */
  order?: boolean;
  /** The shared title row: it goes last, in a box too small for it and a row of play. */
  header: boolean;
}

/** With the heart, shuffle and repeat, then with the heart alone, then without: they go before anything else does. */
const extras = (step: Step): Step[] => [{ ...step, heart: true, order: true }, { ...step, heart: true }, step];

/** Richest first; each step drops the next least needed thing. */
const STEPS: Step[] = [
  ...extras({ switcher: true, artwork: true, lines: 3, progress: true, controls: "all", volume: true, header: true }),
  ...extras({ switcher: true, artwork: true, lines: 3, progress: true, controls: "all", header: true }),
  ...extras({ switcher: false, artwork: true, lines: 3, progress: true, controls: "all", header: true }),
  ...extras({ switcher: false, artwork: true, lines: 2, progress: false, controls: "all", header: true }),
  { switcher: false, artwork: true, lines: 2, progress: false, controls: "main", header: true },
  { switcher: false, artwork: false, lines: 2, progress: false, controls: "main", header: true },
  { switcher: false, artwork: false, lines: 1, progress: false, controls: "main", header: true },
  { switcher: false, artwork: false, lines: 1, progress: false, controls: "play", header: true },
  { switcher: false, artwork: false, lines: 1, progress: false, controls: "play", header: false },
];

function Player({
  player,
  state: reported,
  familyId,
  box,
  players,
  states,
  activeId,
  resting,
  onSelect,
  onDialog,
}: {
  player: MediaPlayer;
  state: MediaPlayerState;
  familyId: string;
  box: HomeWidgetProps["box"];
  players: MediaPlayer[];
  states: Record<string, MediaPlayerState>;
  activeId: string;
  /** There without playing: nothing to skip or turn down, but music to choose, also in a small box. */
  resting: boolean;
  onSelect: (id: string) => void;
  onDialog: (open: boolean) => void;
}) {
  const t = useTranslations("media");
  const { shown: state, send, failed } = usePlayerControls(player, reported);
  const [browseOpen, setOpen] = useState(false);
  const setBrowseOpen = (open: boolean) => {
    setOpen(open);
    onDialog(open);
  };
  const can = (c: Capability) => state.capabilities.includes(c);
  const isUnavailable = state.status === "unavailable";

  const low = resting && state.status !== "playing" && state.status !== "paused";
  const secondLine = low ? state.title : state.artist;

  const hasVolume = can("volume") && !low && !isUnavailable;
  const [volumeOpen, setVolumeOpen] = useState(false);
  if (volumeOpen && !hasVolume) setVolumeOpen(false);
  const volumeButton = useRef<HTMLButtonElement>(null);
  /** The button takes the focus back from the slider it opened. */
  const refocus = useRef(false);
  useEffect(() => {
    if (volumeOpen || !refocus.current) return;
    refocus.current = false;
    volumeButton.current?.focus({ preventScroll: true });
  }, [volumeOpen]);

  const ref = useRef<HTMLDivElement>(null);
  const caps = state.capabilities.join();
  const index = useShrinkStep(ref, STEPS.length, [box.width, box.height, player.id, caps, players.length, Boolean(state.artworkUrl), Boolean(secondLine), low]);
  const step = STEPS[index];
  const volumeRow = hasVolume && Boolean(step.volume);
  const volumeInPlace = hasVolume && !volumeRow && step.controls === "all" && volumeOpen;

  // The playhead moves by arithmetic, once a second, and only while a progress bar is on screen.
  const [now, setNow] = useState(() => new Date());
  const ticking = step.progress && state.status === "playing" && state.duration !== undefined;
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, [ticking]);
  const position = interpolatedPosition(state, now);

  const artwork = state.artworkUrl ? artworkSrc(player.id, familyId, state.artworkUrl) : null;
  const subtitle = isUnavailable ? t("unavailable") : state.status === "off" ? t("off") : low ? t("nothingPlaying") : (state.title ?? t("nothingPlaying"));

  const control = (show: boolean, label: string, icon: ReactNode, command: MediaCommand | null, onClick?: () => void) =>
    show ? (
      <Button
        variant="ghost"
        size="icon"
        className={`${TOUCH} shrink-0`}
        aria-label={label}
        onClick={() => (command ? void send(command) : onClick?.())}
      >
        {icon}
      </Button>
    ) : null;
  const all = step.controls === "all";
  const main = step.controls !== "play";
  const heart = Boolean(step.heart) && can("favorite") && !low;
  const order = Boolean(step.order) && !low;
  const chooseMusic = () => setBrowseOpen(true);

  return (
    <HomeCard ref={ref} testId="home-media" step={index} className={`gap-[0.4em] ${isUnavailable ? "opacity-50" : ""}`}>
      {step.header && <HomeCardHeader icon={Music} title={t("title")} />}
      {step.switcher && (
        <PlayerChoices players={players} states={states} activeId={activeId} onSelect={onSelect} className="shrink-0 gap-[0.3em]" buttonClassName={`${TOUCH} justify-center px-[0.7em] home-meta`} />
      )}
      <div className="flex min-w-0 shrink-0 items-center gap-[0.5em]">
        {step.artwork && (
          <Artwork src={artwork} className="size-[3.2em] shrink-0 rounded-lg object-cover">
            <span className="flex size-[3.2em] shrink-0 items-center justify-center rounded-lg bg-muted">
              <Music className="size-[1.4em] text-muted-foreground" aria-hidden="true" />
            </span>
          </Artwork>
        )}
        {/* The heart takes its room from the song: not where that leaves too little of its name to read. */}
        <div className={`${heart ? "min-w-[9em]" : "min-w-0"} flex-1 leading-tight`}>
          {/* A command that failed is said in a line that is there anyway, so nothing moves away under a finger. */}
          {step.lines >= 2 && <p className={`truncate home-meta ${failed ? "text-destructive" : "text-muted-foreground"}`}>{failed ? t("commandFailed") : player.nickname}</p>}
          <p className={`truncate font-medium ${failed && step.lines === 1 ? "text-destructive" : ""}`}>{failed && step.lines === 1 ? t("commandFailed") : subtitle}</p>
          {step.lines >= 3 && !isUnavailable && secondLine && <p className="truncate home-meta text-muted-foreground">{secondLine}</p>}
        </div>
        {heart && <PlayingHeart playerId={player.id} state={state} className={`${TOUCH} shrink-0`} />}
        {step.controls === "play" &&
          can("transport") &&
          control(true, t("playPause"), state.status === "playing" ? <Pause className="size-5" /> : <Play className="size-5" />, { kind: "playPause" })}
        {step.controls === "play" && low && !can("transport") && control(can("browse"), t("browse"), <ListMusic className="size-5" />, null, chooseMusic)}
      </div>
      {step.progress && !isUnavailable && position !== undefined && state.duration !== undefined && (
        <div className="flex shrink-0 items-center gap-[0.4em] home-label tabular-nums text-muted-foreground">
          <span>{fmt(position)}</span>
          <div className="h-[0.35em] flex-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary" style={{ width: `${Math.min(100, (position / state.duration) * 100)}%` }} />
          </div>
          <span>{fmt(state.duration)}</span>
        </div>
      )}
      {volumeInPlace && (
        <HomeMediaVolume
          state={state}
          send={send}
          onClose={(hadFocus) => {
            refocus.current = hadFocus;
            setVolumeOpen(false);
          }}
        />
      )}
      {main && !volumeInPlace && (
        <div className="flex shrink-0 items-center gap-[0.1em]">
          {control(all && can("power"), state.status === "off" ? t("turnOn") : t("turnOff"), <Power className={`size-5 ${state.status === "off" ? "" : "text-primary"}`} />, {
            kind: "power",
            on: state.status === "off",
          })}
          {order && <ShuffleButton state={state} send={send} className={`${TOUCH} shrink-0`} />}
          {control(can("previous") && !low, t("previous"), <SkipBack className="size-5" />, { kind: "previous" })}
          {control(can("transport"), t("playPause"), state.status === "playing" ? <Pause className="size-5" /> : <Play className="size-5" />, { kind: "playPause" })}
          {control(can("next") && !low, t("next"), <SkipForward className="size-5" />, { kind: "next" })}
          {order && <RepeatButton state={state} send={send} className={`${TOUCH} shrink-0`} />}
          {control((all || low) && can("browse"), t("browse"), <ListMusic className="size-5" />, null, chooseMusic)}
          {all && hasVolume && !volumeRow && (
            <Button ref={volumeButton} variant="ghost" size="icon" className={`${TOUCH} shrink-0`} aria-label={t("volume")} onClick={() => setVolumeOpen(true)}>
              {state.muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
            </Button>
          )}
          {control(all && can("mute") && !can("volume") && !low, state.muted ? t("unmute") : t("mute"), state.muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />, {
            kind: "setMuted",
            muted: !state.muted,
          })}
        </div>
      )}
      {volumeRow && <HomeMediaVolume state={state} send={send} />}
      {/* A sheet over the whole screen, not inside the box (RFC-022 §3.3). */}
      {(can("browse") || browseOpen) &&
        (player.driver === "music_assistant" ? (
          <MusicPicker player={player} familyId={familyId} state={state} send={send} open={browseOpen} onOpenChange={setBrowseOpen} />
        ) : (
          <MediaBrowseSheet
            player={player}
            familyId={familyId}
            open={browseOpen}
            onOpenChange={setBrowseOpen}
            onPlay={(node) => {
              setBrowseOpen(false);
              void send({ kind: "playMedia", contentId: node.id, contentType: node.type });
            }}
          />
        ))}
    </HomeCard>
  );
}

/**
 * The media player in a box (RFC-022 §3.1, fixed): whatever is playing, one
 * device at a time, chosen as on the card (useHomePlayer), with its artwork,
 * track, progress and controls. Every control is 48px and gated on the
 * player's capabilities, as on the card; as the box shrinks shuffle and repeat
 * go first, then the heart, so neither the volume nor the choice of music ever
 * goes for them; then the volume's own row (the loudspeaker opens it instead),
 * then the device switcher,
 * the progress, the less used controls, the artwork and the lines of text,
 * down to the track with play/pause. Browsing opens its
 * sheet over the screen. When nothing plays it stays, as the card does.
 */
export function MediaHomeWidget({ box, editing }: HomeWidgetProps) {
  const t = useTranslations("media");
  const { family, players, states, activeId, player, resting, choose, hold } = useHomePlayer();
  const stateOf = useMemo(() => (player ? states[player.id] : undefined), [player, states]);

  if (!family || !player || !activeId || !stateOf) {
    if (!editing) return null;
    return (
      <HomeCard testId="home-media" icon={Music} title={t("title")}>
        <HomeEmptyLine text={t("nothingPlaying")} />
      </HomeCard>
    );
  }
  return (
    <Player
      key={player.id}
      player={player}
      state={stateOf}
      familyId={family.id}
      box={box}
      players={players}
      states={states}
      activeId={activeId}
      resting={resting}
      onSelect={choose}
      onDialog={hold}
    />
  );
}
