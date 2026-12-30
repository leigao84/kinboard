"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Volume2, VolumeX } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { KNOB } from "@/components/media/progress";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import type { MediaCommand, MediaPlayerState } from "@/plugins/media/types";
import { TOUCH } from "./rest-shared";

/** Opened in the buttons' place, it goes back to them after this long without a touch, as on the idle screen. */
export const HOME_VOLUME_STAYS_MS = 6_000;

/**
 * The volume of the media box: mute, the slider and the level. A box with
 * room shows it as a row of its own; in a smaller one it opens in the buttons'
 * place, and `onClose` puts them back (true: the focus was in here).
 */
export function HomeMediaVolume({
  state,
  send,
  onClose,
}: {
  state: MediaPlayerState;
  send: (command: MediaCommand) => unknown;
  onClose?: (hadFocus: boolean) => void;
}) {
  const t = useTranslations("media");
  const format = useFormatter();
  const root = useRef<HTMLDivElement>(null);
  /** Shown while a finger drags; what the speaker reports counts again when it lets go. */
  const [level, setLevel] = useState<number | null>(null);
  const [touched, setTouched] = useState(0);

  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  const opens = Boolean(onClose);
  useEffect(() => {
    // Not under a finger that is still on it.
    if (!opens || level !== null) return;
    const id = setTimeout(() => close.current?.(!!root.current?.contains(document.activeElement)), HOME_VOLUME_STAYS_MS);
    return () => clearTimeout(id);
  }, [opens, level, touched]);
  useEffect(() => {
    if (opens) root.current?.querySelector<HTMLElement>("[role=slider]")?.focus({ preventScroll: true });
  }, [opens]);

  const percent = Math.round(level ?? (state.muted ? 0 : (state.volume ?? 0) * 100));
  const text = format.number(percent / 100, { style: "percent" });
  return (
    <div ref={root} data-testid="home-media-volume" className="flex min-w-0 shrink-0 items-center gap-[0.3em]">
      {state.capabilities.includes("mute") ? (
        <Button
          variant="ghost"
          size="icon"
          className={`${TOUCH} shrink-0`}
          aria-label={state.muted ? t("unmute") : t("mute")}
          onClick={() => {
            setTouched((n) => n + 1);
            void send({ kind: "setMuted", muted: !state.muted });
          }}
        >
          {state.muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
        </Button>
      ) : (
        <Volume2 className="mx-[0.5em] size-5 shrink-0" aria-hidden="true" />
      )}
      <Slider
        aria-label={t("volume")}
        aria-valuetext={text}
        value={[percent]}
        min={0}
        max={100}
        step={1}
        onValueChange={([value]) => setLevel(value)}
        onValueCommit={([value]) => {
          setLevel(null);
          setTouched((n) => n + 1);
          void send({ kind: "setVolume", volume: value / 100 });
        }}
        className={`min-h-[48px] min-w-0 flex-1 cursor-pointer ${KNOB}`}
      />
      <span className="w-[3.4em] shrink-0 whitespace-nowrap text-right home-meta tabular-nums text-muted-foreground">{text}</span>
      {onClose && (
        <Button variant="ghost" size="icon" className={`${TOUCH} shrink-0`} aria-label={t("volumeDone")} onClick={() => onClose(true)}>
          <Check className="size-5" />
        </Button>
      )}
    </div>
  );
}
