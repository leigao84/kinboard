"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { NowPlaying, useIdleMusic } from "@/components/media/now-playing";
import { NotSetUp, type SaverWidgetProps } from "./shared";

/**
 * What plays, with its buttons, as many players as the box holds. Empty while
 * nothing plays. In the lower half of the screen the cards stand at the foot
 * of the box, so a second player comes in above the clock and pushes upwards.
 */
export function NowPlayingWidget({ item, box, editing }: SaverWidgetProps) {
  const music = useIdleMusic();
  const t = useTranslations("components.layouts");
  const root = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ em: number; low: boolean } | null>(null);
  const plays = music.list.length > 0;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const slot = el.closest<HTMLElement>("[data-layout-item]");
    const low = !!slot?.parentElement && slot.offsetTop * 2 + slot.offsetHeight > slot.parentElement.clientHeight;
    setAt({ em: parseFloat(getComputedStyle(el).fontSize) || 16, low });
  }, [plays, item.text, box.width, box.height]);
  if (!plays) return editing ? <NotSetUp text={music.anyPlayers ? t("idle.nowPlaying") : t("notSetUp.nowPlaying")} /> : null;
  return (
    <div ref={root} className={`flex size-full flex-col ${at?.low ? "justify-end" : ""}`}>
      {at && <NowPlaying music={music} width={box.width} height={box.height} em={at.em} />}
    </div>
  );
}
