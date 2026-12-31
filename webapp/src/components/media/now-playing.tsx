"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Check, Heart, Music, Pause, Play, SkipBack, SkipForward, Speaker, Square, Volume2, VolumeX, type LucideIcon } from "lucide-react";
import { SectionLabel, type RowScale } from "@/components/screensaver-rows";
import { LIST_MORE_CLASS } from "@/components/layouts/list-box";
import { useNowPlaying } from "@/components/widgets/media-player-widget";
import { Slider } from "@/components/ui/slider";
import { usePlayerControls } from "@/hooks/use-player-controls";
import { cardGap, headingHeight, nowPlayingFit, PROGRESS, sliderFits, type NowPlayingSizes } from "@/lib/now-playing-fit";
import type { Capability, MediaPlayerState } from "@/plugins/media/types";
import type { MediaPlayer } from "@/types/database";
import { Artwork } from "./artwork";
import { artworkSrc } from "./artwork-src";
import { useHeart } from "./playing-heart";
import { interpolatedPosition } from "./progress";

/** The volume goes back to the buttons by itself after this long without a touch. */
export const VOLUME_STAYS_MS = 6_000;
/** So long the card says which song was saved, or that something did not work. */
const NOTICE_MS = 6_000;

/** The players the idle screen shows, the one started last first; speakers that only play along come last. */
export function useIdleMusic() {
  const { family, players, states, playing, setHeld } = useNowPlaying();
  const list = useMemo(() => {
    const follows = (id: string) => {
      const leader = states[id]?.group?.leader;
      return leader !== undefined && leader !== id && playing.includes(leader);
    };
    return [...playing.filter((id) => !follows(id)), ...playing.filter(follows)].flatMap((id) => {
      const player = players.find((p) => p.id === id);
      const state = states[id];
      // Stopped with nothing to go on with (a radio, an empty queue): the card would have no button left.
      if (!player || !state || (state.status === "idle" && !state.capabilities.includes("transport"))) return [];
      return [{ player, state }];
    });
  }, [players, states, playing]);
  return { familyId: family?.id, list, setHeld, anyPlayers: players.length > 0 };
}
type IdleMusic = ReturnType<typeof useIdleMusic>;

/** Everything a card shows and does, whatever its size. */
function useCard(player: MediaPlayer, reported: MediaPlayerState) {
  const t = useTranslations("media");
  const { shown: state, send: command } = usePlayerControls(player, reported);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(id);
  }, [notice]);
  const send: typeof command = async (c) => {
    setNotice(null);
    const ok = await command(c);
    if (!ok) setNotice(t("commandFailed"));
    return ok;
  };
  const heart = useHeart(player.id, state, setNotice);
  const can = (c: Capability) => state.capabilities.includes(c);
  const title =
    state.status === "unavailable" ? t("unavailable") : (state.title ?? state.source ?? (state.status === "playing" ? player.nickname : t("nothingPlaying")));
  return { t, state, send, heart, can, notice, title };
}
type Card = ReturnType<typeof useCard>;

function Round({ label, side, icon: Icon, size, filled, pressed, className = "", onClick, takeFocus }: {
  label: string;
  side: number;
  icon: LucideIcon;
  /** The icon's share of the button. */
  size: number;
  /** On a disc of its own, as the play button. */
  filled?: boolean;
  pressed?: boolean;
  className?: string;
  /** `keys`: it was pressed on a keyboard, so the focus has to follow. */
  onClick: (keys: boolean) => void;
  /** Comes up in the place of what had the focus. */
  takeFocus?: boolean;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (takeFocus) ref.current?.focus({ preventScroll: true });
  }, [takeFocus]);
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      onClick={(e) => onClick(e.detail === 0)}
      className={`flex shrink-0 items-center justify-center rounded-full outline-none transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-current ${filled ? "panel-fg-fill" : ""} ${className}`}
      style={{ width: side, height: side }}
    >
      <Icon style={{ width: side * size, height: side * size }} fill={pressed ? "currentColor" : "none"} aria-hidden="true" />
    </button>
  );
}

/** Pause and go on, or stop on a speaker that knows no pause. */
function PlayButton({ card: { t, state, can, send }, side, onPress }: { card: Card; side: number; onPress: () => void }) {
  const onlyStop = can("stop") && !can("transport");
  if (!onlyStop && !can("transport")) return null;
  return (
    <Round
      label={onlyStop ? t("stop") : t("playPause")}
      side={side}
      size={0.45}
      filled
      icon={onlyStop ? Square : state.status === "playing" ? Pause : Play}
      onClick={() => {
        onPress();
        void send({ kind: onlyStop ? "stop" : "playPause" });
      }}
    />
  );
}

/** Opens the volume; on a speaker that can only be muted it does that. */
function VolumeButton({ card: { t, state, can, send }, name, side, volume }: { card: Card; name: string; side: number; volume: CardProps["volume"] }) {
  if (!can("volume") && !can("mute")) return null;
  const opens = can("volume");
  return (
    <Round
      label={opens ? t("volumeOf", { name }) : state.muted ? t("unmute") : t("mute")}
      side={side}
      size={0.44}
      icon={state.muted ? VolumeX : Volume2}
      onClick={opens ? volume.show : () => void send({ kind: "setMuted", muted: !state.muted })}
      takeFocus={volume.takeFocus}
    />
  );
}

/** In the buttons' place while somebody sets the volume; `beside`: always there, after the buttons. */
function Volume({ card: { t, state, can, send }, name, side, volume, beside = false }: { card: Card; name: string; side: number; volume: CardProps["volume"]; beside?: boolean }) {
  const ts = useTranslations("components.screensaver");
  const format = useFormatter();
  const root = useRef<HTMLDivElement>(null);
  /** Under a finger: what it shows, until the finger lets go. Keys send at once and need none. */
  const [level, setLevel] = useState<number | null>(null);
  const held = useRef(false);
  const release = () => {
    held.current = false;
    setLevel(null);
  };
  const [touched, setTouched] = useState(0);
  const close = useRef(volume.close);
  useEffect(() => {
    close.current = volume.close;
  });
  useEffect(() => {
    // Not under a finger that is still on it.
    if (level !== null || beside) return;
    // The focus goes back to the button if it was in here: a key pressed on nothing wakes the screen.
    const id = setTimeout(() => close.current(!!root.current?.contains(document.activeElement)), VOLUME_STAYS_MS);
    return () => clearTimeout(id);
  }, [level, touched, beside]);
  const { takeFocus } = volume;
  useEffect(() => {
    if (takeFocus) root.current?.querySelector<HTMLElement>("[role=slider]")?.focus({ preventScroll: true });
  }, [takeFocus]);
  const percent = level ?? (state.muted ? 0 : Math.round((state.volume ?? 0) * 100));
  const text = format.number(percent / 100, { style: "percent" });
  return (
    <div ref={root} className={`flex min-w-0 flex-1 items-center ${beside ? "gap-[0.2em]" : "gap-[0.7em]"}`} data-testid="now-playing-volume">
      {can("mute") ? (
        <Round
          label={state.muted ? t("unmute") : t("mute")}
          side={side}
          size={0.44}
          icon={state.muted ? VolumeX : Volume2}
          onClick={() => {
            setTouched((n) => n + 1);
            void send({ kind: "setMuted", muted: !state.muted });
          }}
        />
      ) : (
        <Volume2 className="mx-[0.4em] size-[1.4em] shrink-0" aria-hidden="true" />
      )}
      <Slider
        aria-label={t("volumeOf", { name })}
        aria-valuetext={text}
        value={[percent]}
        min={0}
        max={100}
        step={1}
        onPointerDown={() => {
          held.current = true;
          setLevel(percent);
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
        onValueChange={([value]) => {
          if (held.current) setLevel(value);
        }}
        onValueCommit={([value]) => {
          setTouched((n) => n + 1);
          void send({ kind: "setVolume", volume: value / 100 });
        }}
        className="panel-sage min-w-0 flex-1 cursor-pointer [&>span:first-child]:h-2 [&>span:first-child]:bg-[rgb(var(--screensaver-panel-fg-rgb,255_255_255)/0.2)] [&>span:first-child>span]:bg-current [&_[role=slider]]:size-7 [&_[role=slider]]:border-0 [&_[role=slider]]:bg-[rgb(var(--screensaver-panel-fg-rgb,255_255_255))]"
        style={{ height: side }}
      />
      {!beside && (
        <>
          <span className="panel-fg-80 w-[2.9em] shrink-0 whitespace-nowrap text-right tabular-nums">{text}</span>
          <Round label={ts("volumeDone")} side={side} size={0.44} icon={Check} onClick={volume.close} />
        </>
      )}
    </div>
  );
}

/** How far the song is, by arithmetic: a small thing of its own, so that a second passing draws nothing else. */
function Progress({ state }: { state: MediaPlayerState }) {
  const [now, setNow] = useState(() => new Date());
  const known = state.duration !== undefined && state.duration > 0 && state.position !== undefined;
  const runs = known && state.status === "playing";
  useEffect(() => {
    if (!runs) return;
    let id: ReturnType<typeof setInterval> | undefined;
    const tick = () => setNow(new Date());
    const start = () => {
      clearInterval(id);
      if (document.hidden) return;
      tick();
      id = setInterval(tick, 1000);
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", start);
    };
  }, [runs]);
  if (!known) return null;
  const share = Math.min(1, (interpolatedPosition(state, now) ?? 0) / state.duration!);
  return (
    <div className="overflow-hidden rounded-full bg-[rgb(var(--screensaver-panel-fg-rgb,255_255_255)/0.2)]" style={{ height: PROGRESS }} data-testid="now-playing-progress">
      <div className="panel-sage h-full rounded-full bg-current" style={{ width: `${share * 100}%` }} />
    </div>
  );
}

function Cover({ player, familyId, state, side, radius }: { player: MediaPlayer; familyId: string; state: MediaPlayerState; side: number; radius: string }) {
  // Only what the server fetches for us: a screen that is on all day asks no station's own host for its picture.
  const own = state.artworkUrl?.startsWith("/") && !state.artworkUrl.startsWith("//") ? state.artworkUrl : undefined;
  return (
    <div className={`shrink-0 overflow-hidden panel-fg-fill ${radius}`} style={{ width: side, height: side }} data-testid="now-playing-cover">
      <Artwork src={artworkSrc(player.id, familyId, own)} className="size-full object-cover">
        <span className="flex size-full items-center justify-center panel-fg-70">
          <Music className="size-2/5" strokeWidth={1.75} aria-hidden="true" />
        </span>
      </Artwork>
    </div>
  );
}

function Room({ name, className }: { name: string; className: string }) {
  return (
    <span className={`flex min-w-0 items-center gap-[0.35em] panel-fg-60 ${className}`}>
      <Speaker className="size-[1em] shrink-0" aria-hidden="true" />
      <span className="truncate">{name}</span>
    </span>
  );
}

interface CardProps {
  player: MediaPlayer;
  state: MediaPlayerState;
  name: string;
  familyId: string;
  sizes: NowPlayingSizes;
  volume: { open: boolean; takeFocus: boolean; show: (keys: boolean) => void; close: (keys: boolean) => void };
  /** Pause or go on was pressed: this card stays where it is. */
  onPlayPressed: () => void;
}

function LargeCard({ player, state: reported, name, familyId, sizes, volume, onPlayPressed }: CardProps) {
  const card = useCard(player, reported);
  const { t, state, can, send, heart, notice, title } = card;
  const button = { side: sizes.touch, size: 0.47 };
  const buttons: ReactNode[] = [
    heart.known && <Round key="heart" {...button} label={heart.label} icon={Heart} pressed={heart.on} className={heart.on ? "panel-sage" : ""} onClick={heart.turn} />,
    can("previous") && <Round key="previous" {...button} label={t("previous")} icon={SkipBack} onClick={() => void send({ kind: "previous" })} />,
    <PlayButton key="play" card={card} side={sizes.play} onPress={onPlayPressed} />,
    can("next") && <Round key="next" {...button} label={t("next")} icon={SkipForward} onClick={() => void send({ kind: "next" })} />,
  ].filter(Boolean);
  const plays = can("transport") || can("stop");
  const beside = can("volume") && sliderFits(sizes, buttons.length - Number(plays) + Number(can("mute")));
  return (
    <section
      aria-label={name}
      className="screensaver-panel gpu-blur flex flex-col rounded-[0.7em]"
      style={{ padding: sizes.pad, gap: sizes.gap }}
      data-testid="now-playing-large"
    >
      <div className="flex min-w-0 items-center" style={{ gap: sizes.gap, height: sizes.head }}>
        <Cover player={player} familyId={familyId} state={state} side={sizes.cover} radius="rounded-[0.6em]" />
        <div className="flex min-w-0 flex-1 flex-col gap-[0.15em]">
          <Room name={name} className="text-[0.9em] leading-[1.3]" />
          <p className="panel-fg line-clamp-2 text-[1.25em] font-semibold leading-[1.2] [overflow-wrap:break-word]">{title}</p>
          {(notice ?? state.artist) && (
            <p className={`panel-fg-80 leading-[1.3] ${notice ? "line-clamp-2" : "truncate"}`} role={notice ? "status" : undefined}>
              {notice ?? state.artist}
            </p>
          )}
        </div>
      </div>
      <Progress state={state} />
      <div className={`flex items-center ${beside ? "gap-[0.5em]" : "justify-between"}`} style={{ height: sizes.play }}>
        {beside ? (
          <>
            {buttons}
            <Volume card={card} name={name} side={sizes.touch} volume={volume} beside />
          </>
        ) : volume.open ? (
          <Volume card={card} name={name} side={sizes.touch} volume={volume} />
        ) : (
          <>
            {buttons}
            <VolumeButton card={card} name={name} side={sizes.touch} volume={volume} />
          </>
        )}
      </div>
    </section>
  );
}

function RowCard({ player, state: reported, name, familyId, sizes, volume, onPlayPressed }: CardProps) {
  const card = useCard(player, reported);
  const { t, state, can, send, notice, title } = card;
  const skip = (to: "previous" | "next") =>
    sizes.row.skip && can(to) && (
      <Round label={t(to)} side={sizes.touch} size={0.44} icon={to === "next" ? SkipForward : SkipBack} onClick={() => void send({ kind: to })} />
    );
  return (
    <section
      aria-label={name}
      className="screensaver-panel gpu-blur flex items-center gap-[0.7em] rounded-[0.7em]"
      style={{ padding: sizes.row.pad, height: sizes.row.height }}
      data-testid="now-playing-row"
    >
      <Cover player={player} familyId={familyId} state={state} side={sizes.row.cover} radius="rounded-[0.5em]" />
      {volume.open ? (
        <Volume card={card} name={name} side={sizes.touch} volume={volume} />
      ) : (
        <>
          <div className="flex min-w-0 flex-1 flex-col">
            <p className="panel-fg truncate text-[1.05em] font-semibold leading-[1.35]">{title}</p>
            {notice ? <p className="panel-fg-80 truncate text-[0.9em] leading-[1.35]" role="status">{notice}</p> : <Room name={name} className="text-[0.9em] leading-[1.35]" />}
          </div>
          {sizes.row.volume && <VolumeButton card={card} name={name} side={sizes.touch} volume={volume} />}
          {skip("previous")}
          <PlayButton card={card} side={sizes.touch} onPress={onPlayPressed} />
          {skip("next")}
        </>
      )}
    </section>
  );
}

/**
 * What plays, on the idle screen: the player started last as a card with its
 * cover and buttons, the others as rows. Everything on it works without
 * waking the screen (data-no-wake, lib/screensaver-gate.ts), the drag of the
 * volume too; a tap beside it wakes as ever. It draws into a room it did not
 * choose (lib/now-playing-fit.ts) and asks for nothing of its own: the states
 * are the ones every card reads, kept up by the family's live updates.
 */
export function NowPlaying({ music: { list, familyId, setHeld }, width, height, em, label = "box" }: {
  music: IdleMusic;
  width: number;
  height: number;
  em: number;
  /** The heading's size: that of the lists beside it. */
  label?: RowScale;
}) {
  const t = useTranslations("components.screensaver");
  const tl = useTranslations("components.layouts");
  /** The player whose volume is open, and the order the cards had then: none moves away under a finger. */
  const [volume, setVolume] = useState<{ id: string; order: string[] } | null>(null);
  /** The player at whose volume somebody is with a keyboard: the focus goes in and out with them. */
  const [byKeys, setByKeys] = useState<string | null>(null);
  /**
   * The order when somebody paused or went on here. A paused player would go
   * behind those that play, and another room's button come up under the
   * finger that wants to go on. Until a player comes or leaves.
   */
  const [kept, setKept] = useState<string[] | null>(null);
  if (kept && (kept.length !== list.length || list.some(({ player }) => !kept.includes(player.id)))) setKept(null);
  const order = volume?.order ?? kept;
  const cards = useMemo(() => {
    if (!order) return list;
    const place = ({ player }: (typeof list)[number]) => (order.indexOf(player.id) + 1 || order.length + 1);
    return [...list].sort((a, b) => place(a) - place(b));
  }, [list, order]);
  if (!familyId || cards.length === 0) return null;

  const fit = nowPlayingFit({ count: cards.length, width, height, em });
  // The room; the player's own name where two stand in one.
  const nameOf = ({ player, state }: (typeof list)[number]) =>
    state.room && !cards.some((c) => c.player.id !== player.id && c.state.room === state.room) ? state.room : player.nickname;
  const open = (id: string, on: boolean, keys: boolean) => {
    setVolume(on ? { id, order: cards.map((c) => c.player.id) } : null);
    setByKeys(keys ? id : null);
    setHeld(on ? id : undefined);
  };
  const more = cards.length - fit.shown;
  return (
    <div data-no-wake data-testid="now-playing" style={{ fontSize: fit.em }}>
      <div className="flex flex-col justify-end pb-[0.5em]" style={{ height: headingHeight(fit.em) }}>
        <SectionLabel icon={Music} label={t("nowPlayingLabel")} scale={label} />
      </div>
      <div className="flex flex-col" style={{ gap: cardGap(fit.em) }}>
        {cards.slice(0, fit.shown).map((c, i) => {
          const { id } = c.player;
          const Card = i === 0 && fit.large ? LargeCard : RowCard;
          return (
            <Card
              key={id}
              {...c}
              name={nameOf(c)}
              familyId={familyId}
              sizes={fit}
              volume={{ open: volume?.id === id, takeFocus: byKeys === id, show: (keys) => open(id, true, keys), close: (keys) => open(id, false, keys) }}
              onPlayPressed={() => setKept(cards.map((x) => x.player.id))}
            />
          );
        })}
        {more > 0 && (
          <div data-testid="list-more" className={`${LIST_MORE_CLASS} leading-[1.5]`}>
            {tl("more", { count: more })}
          </div>
        )}
      </div>
    </div>
  );
}
