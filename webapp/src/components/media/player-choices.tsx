"use client";

import { AudioLines } from "lucide-react";
import { useTranslations } from "next-intl";
import type { MediaPlayer } from "@/types/database";
import type { MediaPlayerState } from "@/plugins/media/types";

/**
 * Every speaker, to change to, in the order of the settings whatever plays, so
 * that no name moves away under a finger. The ones playing carry a mark. With
 * more than the card is wide, the row scrolls.
 */
export function PlayerChoices({ players, states, activeId, onSelect, className = "", buttonClassName }: {
  players: MediaPlayer[];
  states: Record<string, MediaPlayerState>;
  activeId?: string;
  onSelect: (id: string) => void;
  className?: string;
  buttonClassName: string;
}) {
  const t = useTranslations("media");
  if (players.length < 2) return null;
  return (
    <div data-scrolls-sideways className={`scrollbar-hide flex min-w-0 overflow-x-auto ${className}`}>
      {players.map(({ id, nickname }) => (
        <button
          key={id}
          type="button"
          aria-pressed={id === activeId}
          onClick={() => onSelect(id)}
          className={`flex shrink-0 items-center gap-[0.35em] whitespace-nowrap rounded-full ${buttonClassName} ${id === activeId ? "bg-primary text-primary-foreground" : "bg-muted"}`}
        >
          {states[id]?.status === "playing" && <AudioLines className="size-[1.1em] shrink-0" role="img" aria-label={t("queueNow")} aria-hidden={false} />}
          {nickname}
        </button>
      ))}
    </div>
  );
}
