"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useFamilyStore } from "@/stores/family-store";
import { useMediaPlayers } from "@/hooks/use-media-players";
import { useMediaPlayerStates } from "@/hooks/use-media-player-state";
import { PlayerCard } from "@/components/media/player-card";
import { useHomePlayer } from "@/components/media/use-home-player";

/**
 * A device this screen saw playing stays this long after a pause or a stop, so
 * that it can go on from here. Both alike: some radios only know stop, and
 * many devices report nothing at all between two songs.
 */
export const STAYS_MS = 5 * 60_000;
const still = (status?: string) => status === "paused" || status === "idle";

/**
 * Whatever is playing, one device at a time.
 *
 * Absent when nothing plays, a short while after it stopped — the rule the attention panel already follows, and
 * what earns a widget its space on a wall. Two things playing at once and the
 * most recently started wins, measured as the first render in which we saw the
 * device playing, because not every driver reports a start time. RFC-003 §7.
 *
 * The "first seen playing" bookkeeping is state, never a Map mutated during
 * render: an earlier draft kept a `Map` in a `useState` initializer and
 * mutated it inside the `useMemo` that computed the play order — a side effect
 * during the render phase, the same class of bug PR #241 fixed elsewhere in
 * this codebase, which StrictMode's double render would apply twice. It is a
 * turn number rather than a time: the order is all it is for. A new Map is
 * set, during render, only when the set of playing devices changed, so
 * rendering twice changes nothing.
 */
export function useNowPlaying() {
  const { family } = useFamilyStore();
  const { data: players = [] } = useMediaPlayers();
  const [selected, setSelected] = useState<string | undefined>();
  /** Somebody is choosing music or speakers for it: it stays, also once its song has ended. */
  const [held, setHeld] = useState<string | undefined>();

  const states = useMediaPlayerStates(players, selected);

  const playingIds = useMemo(
    () => players.map((p) => p.id).filter((id) => states[id]?.status === "playing"),
    [players, states],
  );

  // The turn each playing device was first seen in; devices seen together
  // share one, and a stopped device is forgotten.
  const playingKey = playingIds.join(",");
  const [seen, setSeen] = useState<{ key: string; turn: number; at: Map<string, number> }>(() => ({
    key: "",
    turn: 0,
    at: new Map(),
  }));
  const [staying, setStaying] = useState<string[]>([]);
  if (playingKey !== seen.key) {
    const before = seen.key ? seen.key.split(",") : [];
    setStaying((was) => [...new Set([...was, ...before])].filter((id) => !playingIds.includes(id)));
    const turn = seen.turn + 1;
    const at = new Map<string, number>();
    for (const id of [...staying, ...before]) if (seen.at.has(id)) at.set(id, seen.at.get(id)!);
    for (const id of playingIds) at.set(id, seen.at.get(id) ?? turn);
    setSeen({ key: playingKey, turn, at });
  }
  const seenPlayingAt = seen.at;

  const stayingKey = staying.map((id) => `${id}:${still(states[id]?.status)}`).join(",");
  useEffect(() => {
    const timers = stayingKey
      .split(",")
      .filter(Boolean)
      .map((entry) => {
        const [id, stays] = entry.split(":");
        return setTimeout(
          () => setStaying((was) => was.filter((x) => x !== id)),
          stays === "true" ? STAYS_MS : 0,
        );
      });
    return () => timers.forEach(clearTimeout);
  }, [stayingKey]);

  const playing = useMemo(
    () => {
      const list = [
        ...[...playingIds].sort((a, b) => (seenPlayingAt.get(b) ?? 0) - (seenPlayingAt.get(a) ?? 0)),
        ...staying.filter((id) => !playingIds.includes(id) && still(states[id]?.status)),
      ];
      return held && !list.includes(held) ? [...list, held] : list;
    },
    [playingIds, seenPlayingAt, staying, states, held],
  );

  const activeId = held ?? (selected && playing.includes(selected) ? selected : playing[0]);
  const player = activeId ? players.find((p) => p.id === activeId) : undefined;
  return { family, players, states, playing, activeId, player, setSelected, setHeld };
}

/**
 * The card: the device playing, with a switcher when several are. When nothing
 * plays it stays, lower, with the speaker used last and all others to choose
 * from (useHomePlayer).
 */
export function MediaPlayerWidget() {
  const t = useTranslations("media");
  const { family, players, states, choices, activeId, player, resting, choose, hold } = useHomePlayer();

  if (!family || !player) return null;

  return (
    <section className="col-span-1 sm:col-span-2" aria-label={t("title")}>
      {choices.length > 1 && (
        <div className="mb-2 flex gap-1.5 overflow-x-auto">
          {choices.map((id) => {
            const p = players.find((x) => x.id === id);
            if (!p) return null;
            return (
              <button
                key={id}
                aria-pressed={id === activeId}
                onClick={() => choose(id)}
                className={`min-h-[44px] shrink-0 rounded-full px-3 text-xs ${
                  id === activeId ? "bg-primary text-primary-foreground" : "bg-muted"
                }`}
              >
                {p.nickname}
              </button>
            );
          })}
        </div>
      )}
      <PlayerCard key={player.id} player={player} state={states[player.id]} familyId={family.id} onDialog={hold} compact={resting} />
    </section>
  );
}
