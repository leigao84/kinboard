"use client";

import { useEffect, useRef, useState } from "react";
import type { MediaCommand, MediaPlayerState } from "@/plugins/media/types";
import type { MediaPlayer } from "@/types/database";
import { useMediaCommand } from "./use-media-player-state";

/** How long a tap's result stays on screen after the speaker took it, for its own report to arrive. */
export const SETTLE_MS = 3_000;

/** These may follow one another while the first is still under way: the last level counts, and two taps skip two songs. */
const REPEATABLE: MediaCommand["kind"][] = ["setVolume", "seek", "next", "previous", "repeat"];

type Expected = Partial<Pick<MediaPlayerState, "muted" | "volume" | "status" | "shuffle" | "repeat">>;

/** What the player will look like once it has done this; nothing when only the player can tell. */
export function expectedAfter(command: MediaCommand, state: MediaPlayerState): Expected {
  switch (command.kind) {
    case "setMuted":
      return { muted: command.muted };
    case "setVolume":
      return { volume: command.volume, ...(state.muted ? { muted: false } : {}) };
    case "playPause":
      return { status: state.status === "playing" ? "paused" : "playing" };
    case "shuffle":
      return { shuffle: command.on };
    case "repeat":
      return { repeat: command.mode };
    default:
      return {};
  }
}

/** The commands for one tap. A level somebody sets is one they want to hear, so it ends the mute first. */
export function commandsFor(command: MediaCommand, state: MediaPlayerState): MediaCommand[] {
  return command.kind === "setVolume" && state.muted && state.capabilities.includes("mute")
    ? [{ kind: "setMuted", muted: false }, command]
    : [command];
}

/**
 * A player's state and its controls, for every card that shows one.
 *
 * A tap shows at once and nothing is switched off meanwhile: greying the card
 * out until the speaker has answered made it flicker on every tap. A second tap
 * on the same switch is dropped while the first is under way. Give the card the
 * player's id as its key: a tap belongs to one player.
 */
export function usePlayerControls(player: MediaPlayer, state: MediaPlayerState) {
  const { run } = useMediaCommand();
  const [failed, setFailed] = useState(false);
  const [expected, setExpected] = useState<Expected>({});
  const underWay = useRef(new Set<MediaCommand["kind"]>());
  /** By field: the tap that set it last. An older one that ends does not take it back. */
  const setBy = useRef(new Map<string, number>());
  const taps = useRef(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const all = timers.current;
    return () => all.forEach(clearTimeout);
  }, []);

  const shown: MediaPlayerState = state.status === "unavailable" ? state : { ...state, ...expected };

  /** False when it did not work, for a dialog over the card that says `failed`. */
  const send = async (command: MediaCommand): Promise<boolean> => {
    if (underWay.current.has(command.kind) && !REPEATABLE.includes(command.kind)) return true;
    underWay.current.add(command.kind);
    setFailed(false);
    const tap = ++taps.current;
    const change = expectedAfter(command, shown);
    const fields = Object.keys(change) as (keyof Expected)[];
    fields.forEach((field) => setBy.current.set(field, tap));
    if (fields.length) setExpected((was) => ({ ...was, ...change }));
    const forget = () =>
      setExpected((was) => {
        const next = { ...was };
        for (const field of fields) if (setBy.current.get(field) === tap) delete next[field];
        return next;
      });
    try {
      const steps = commandsFor(command, shown);
      // Some speakers refuse to end a mute, but do when the volume changes: the last step decides.
      for (const step of steps.slice(0, -1)) await run(player, step).catch(() => {});
      await run(player, steps[steps.length - 1]);
      if (fields.length) {
        const timer = setTimeout(() => {
          timers.current.delete(timer);
          forget();
        }, SETTLE_MS);
        timers.current.add(timer);
      }
      return true;
    } catch {
      // Quiet: a wall display must not raise a modal nobody is standing at.
      forget();
      setFailed(true);
      return false;
    } finally {
      underWay.current.delete(command.kind);
    }
  };

  return { shown, send, failed };
}
