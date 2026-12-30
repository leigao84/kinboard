"use client";

import { useEffect, useState } from "react";
import { useNowPlaying } from "@/components/widgets/media-player-widget";

/** The speaker this screen last saw playing. */
const LAST_KEY = "tiedenwerk.last_player";
const storedLast = () => {
  try {
    return localStorage.getItem(LAST_KEY) ?? undefined;
  } catch {
    return undefined;
  }
};

/**
 * The player on Home: whatever is playing (useNowPlaying), and when nothing is,
 * the one used last, so that music can be started from here. Then every speaker
 * can be chosen instead. Absent only without a player, or until its state has
 * been read. `resting`: it is there without playing.
 */
export function useHomePlayer() {
  const { family, players, states, playing, activeId: playingId, setSelected } = useNowPlaying();
  const [picked, setPicked] = useState<string>();
  /** Somebody is choosing music or speakers for it: it stays, whatever starts or stops meanwhile. */
  const [held, setHeld] = useState<string>();
  const [last, setLast] = useState(storedLast);

  const heard = playingId && states[playingId]?.status === "playing" ? playingId : last;
  if (heard !== last) setLast(heard);
  useEffect(() => {
    try {
      if (last) localStorage.setItem(LAST_KEY, last);
    } catch {}
  }, [last]);

  const reachable = (id?: string) => !!id && !!states[id] && states[id].status !== "unavailable";
  const known = (id?: string) => players.some((p) => p.id === id);
  // Until the one used last has been read, another one must not take its place for a moment.
  const waiting = known(last) ? states[last!]?.unread : players.some((p) => states[p.id]?.unread);
  const rest = known(picked)
    ? picked
    : waiting
      ? undefined
      : known(last) && reachable(last)
        ? last
        : (players.find((p) => reachable(p.id)) ?? players.find((p) => p.id === last) ?? players[0])?.id;

  const activeId = known(held) ? held : (playingId ?? rest);
  const player = players.find((p) => p.id === activeId);
  const shown = playing.length ? playing : players.map((p) => p.id);
  const choices = activeId && !shown.includes(activeId) ? [...shown, activeId] : shown;
  const choose = (id: string) => {
    setPicked(id);
    setSelected(id);
  };
  const hold = (open: boolean) => setHeld(open ? activeId : undefined);
  return { family, players, states, choices, activeId, player, resting: !!activeId && !playing.includes(activeId), choose, hold };
}
