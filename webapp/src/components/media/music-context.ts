"use client";

import { createContext, useContext } from "react";
import type { MediaPlayer } from "@/types/database";
import type { MusicCategory, MusicNode } from "@/plugins/media/types";

/** What is known of an item before it has been read: enough to draw its page at once. */
export type MusicHint = Pick<MusicNode, "id" | "type" | "title"> & Partial<MusicNode>;

/** A page over the start of the picker. */
export type MusicView =
  | { kind: "item"; node: MusicHint }
  /** Everything of one kind that a search finds. */
  | { kind: "hits"; query: string; category: MusicCategory }
  /** All songs of an artist. */
  | { kind: "songs"; node: MusicHint };

export interface MusicPickerApi {
  player: MediaPlayer;
  familyId: string;
  /** The queue takes more songs. */
  canQueue: boolean;
  /** A narrow screen: a row's menu comes from the bottom edge. */
  phone: boolean;
  /** `from` gets the focus back when the page is left again. */
  openView: (view: MusicView, from: HTMLElement | null) => void;
  start: (node: MusicHint, how: { mode: "now" | "next" | "end"; from?: string; shuffle?: boolean }) => void;
  favorite: (node: MusicNode, on: boolean) => void;
  isPlaying: (node: MusicNode) => boolean;
}

export const MusicPickerContext = createContext<MusicPickerApi | null>(null);

export function useMusicPicker(): MusicPickerApi {
  const api = useContext(MusicPickerContext);
  if (!api) throw new Error("outside the music picker");
  return api;
}
