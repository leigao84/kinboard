"use client";

import { useEffect, useRef, useState } from "react";
import { Heart } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SETTLE_MS } from "@/hooks/use-player-controls";
import { useFavoritePlaying } from "@/hooks/use-music-library";
import type { MediaPlayerState } from "@/plugins/media/types";
import { useMusicFailure } from "./use-music-failure";

/**
 * The heart of the song that plays: filled when it is a favourite, a tap turns
 * it over. Absent when the song cannot be told. It answers at once and belongs
 * to the song it was tapped on, not to the next one.
 */
export function PlayingHeart({ playerId, state, className }: { playerId: string; state: MediaPlayerState; className?: string }) {
  const t = useTranslations("media");
  const failure = useMusicFailure();
  const { mutate, isPending } = useFavoritePlaying(playerId);
  const [tapped, setTapped] = useState<{ song: string; on: boolean } | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(settle.current), []);

  if (!state.capabilities.includes("favorite")) return null;
  const song = JSON.stringify([state.title, state.artist]);
  const on = tapped?.song === song ? tapped.on : state.favorite === true;

  const turn = () => {
    if (isPending) return;
    clearTimeout(settle.current);
    setTapped({ song, on: !on });
    mutate(!on, {
      onSuccess: ({ favorite, song: saved }) => {
        settle.current = setTimeout(() => setTapped(null), SETTLE_MS);
        // A station only announces its song: say which one was found for it.
        if (!saved || (state.duration !== undefined && saved.title === state.title)) return;
        const name = saved.artist ? t("songBy", { title: saved.title, artist: saved.artist }) : saved.title;
        toast.success(t(favorite ? "favoriteSaved" : "favoriteRemoved", { name }), { id: "music" });
      },
      onError: (error) => {
        setTapped(null);
        toast.error(failure(error, true), { id: "music" });
      },
    });
  };

  return (
    <Button
      variant="ghost"
      size="icon"
      className={className}
      aria-pressed={on}
      aria-label={on ? t("removeFavorite") : t("addFavorite")}
      onClick={turn}
    >
      <Heart className={`!size-[1.375rem] ${on ? "fill-current text-primary-strong" : ""}`} aria-hidden="true" />
    </Button>
  );
}
