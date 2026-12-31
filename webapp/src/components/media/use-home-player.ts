"use client";

import { useEffect, useState } from "react";
import { STAYS_MS, useNowPlaying } from "@/components/widgets/media-player-widget";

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
 * the one used last, so that music can be started from here. Every speaker can
 * be chosen instead, also a silent one while another plays: it then stays for
 * five minutes, or for as long as it plays itself. Absent only without a player, or until its state has
 * been read. `resting`: it is there without playing.
 */
export function useHomePlayer() {
  const { family, players, states, playing, activeId: playingId, setSelected } = useNowPlaying();
  const [picked, setPicked] = useState<string>();
  /** Somebody is choosing music or speakers for it: it stays, whatever starts or stops meanwhile. */
  const [held, setHeld] = useState<string>();
  /** A silent one, chosen while another plays. */
  const [instead, setInstead] = useState<string>();
  const [last, setLast] = useState(storedLast);

  const heard = playingId && states[playingId]?.status === "playing" ? playingId : last;
  if (heard !== last) setLast(heard);
  useEffect(() => {
    try {
      if (last) localStorage.setItem(LAST_KEY, last);
    } catch {}
  }, [last]);

  // It plays now, or nothing else does: the usual rules are enough.
  if (instead && (!playing.length || playing.includes(instead))) setInstead(undefined);
  useEffect(() => {
    // The five minutes start again when the choice of music closes.
    if (!instead || held) return;
    const timer = setTimeout(() => setInstead(undefined), STAYS_MS);
    return () => clearTimeout(timer);
  }, [instead, held]);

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

  const activeId = known(held) ? held : known(instead) ? instead : (playingId ?? rest);
  const player = players.find((p) => p.id === activeId);
  const choose = (id: string) => {
    setPicked(id);
    setSelected(id);
    setInstead(playing.length && !playing.includes(id) ? id : undefined);
  };
  const hold = (open: boolean) => setHeld(open ? activeId : undefined);
  return { family, players, states, activeId, player, resting: !!activeId && !playing.includes(activeId), choose, hold };
}
