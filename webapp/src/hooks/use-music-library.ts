"use client";

import { useEffect, useState } from "react";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { MusicCategory, MusicNode, MusicPage } from "@/plugins/media/types";
import { LIVE_POLL_MS, musicRequest, useMediaLive } from "./use-media-player-state";

/**
 * Music Assistant's library, search and queue for one player. Every id is the
 * server's signed handle: it is passed back as it came and means nothing here.
 */

/** As the server sends them (plugins/media/server/library.ts). */
const PAGE = 50;
export const SEARCH_WAIT_MS = 300;
/** A letter alone finds everything and nothing. */
const SEARCH_FROM = 2;
/** Going back to a page shows it as it was, without a wait. */
const FRESH_MS = 60_000;

const keyOf = (playerId: string, ...rest: unknown[]) => ["music", playerId, ...rest];

/** What was played lately, newest first. */
export function useRecentMusic(playerId: string, enabled = true) {
  return useQuery({
    queryKey: keyOf(playerId, "recent"),
    enabled,
    queryFn: async ({ signal }) => (await musicRequest(playerId, { kind: "recent" }, signal)).nodes,
  });
}

/** Pages after the first, for a list that grows while it is scrolled. */
function pages(load: (offset: number, signal: AbortSignal) => Promise<MusicPage | undefined>) {
  return {
    staleTime: FRESH_MS,
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }: { pageParam: number; signal: AbortSignal }) =>
      (await load(pageParam, signal)) ?? { nodes: [], more: false },
    getNextPageParam: (last: MusicPage, _all: MusicPage[], offset: number) => (last.more ? offset + PAGE : undefined),
  };
}

/** One kind of the library, all or the favourites. */
export function useMusicLibrary(playerId: string, category: MusicCategory, favorite: boolean, enabled = true) {
  return useInfiniteQuery({
    queryKey: keyOf(playerId, "library", category, favorite),
    enabled,
    ...pages((offset, signal) => musicRequest(playerId, { kind: "library", category, favorite, offset }, signal)),
  });
}

/**
 * What is found for `text` while it is typed. An answer that a newer text has
 * overtaken is dropped; until the new one is there, the last one stays, and
 * `isPlaceholderData` says so. With a `category`, up to fifty of that kind alone.
 */
export function useMusicSearch(playerId: string, text: string, category?: MusicCategory) {
  const typed = text.trim();
  const [query, setQuery] = useState(typed);
  useEffect(() => {
    const id = setTimeout(() => setQuery(typed), SEARCH_WAIT_MS);
    return () => clearTimeout(id);
  }, [typed]);
  const enabled = query.length >= SEARCH_FROM && typed.length >= SEARCH_FROM;
  const result = useQuery({
    queryKey: keyOf(playerId, "search", query, category),
    enabled,
    staleTime: FRESH_MS,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => musicRequest(playerId, { kind: "search", query, category }, signal),
  });
  return { ...result, data: enabled ? result.data : undefined, isWaiting: enabled && (query !== typed || result.isFetching) };
}

/** An album, a playlist or an artist, with the first page of what it holds. */
export function useMusicItem(playerId: string, item: string | undefined) {
  return useQuery({
    queryKey: keyOf(playerId, "open", item),
    enabled: !!item,
    staleTime: FRESH_MS,
    queryFn: ({ signal }) => musicRequest(playerId, { kind: "open", item: item! }, signal),
  });
}

/** Everything in an album, a playlist or by an artist, page after page. */
export function useMusicItemPart(playerId: string, item: string | undefined, part: "tracks" | "albums", enabled = true) {
  return useInfiniteQuery({
    queryKey: keyOf(playerId, "part", item, part),
    enabled: enabled && !!item,
    ...pages(async (offset, signal) => (await musicRequest(playerId, { kind: "open", item: item!, part, offset }, signal))[part]),
  });
}

/** The queue with covers. A change to it arrives by itself (listen-to-media.ts). */
export function useMusicQueue(playerId: string, enabled = true) {
  const live = useMediaLive();
  return useQuery({
    queryKey: ["media-queue", playerId, "covers"],
    enabled,
    queryFn: ({ signal }) => musicRequest(playerId, { kind: "upNext" }, signal),
    refetchInterval: (q) => (live && !q.state.error ? LIVE_POLL_MS : 10_000),
  });
}

/** Play something: now, after what plays, or at the end of the queue. */
export function useStartMusic(playerId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (what: { item: string; mode: "now" | "next" | "end"; from?: string; shuffle?: boolean }) =>
      musicRequest(playerId, { kind: "start", ...what }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["media-states"] });
      void qc.invalidateQueries({ queryKey: ["media-queue", playerId] });
      void qc.invalidateQueries({ queryKey: keyOf(playerId, "recent") });
    },
  });
}

/** Sets the heart of `item` in every list that shows it, and leaves the lists as long as they are. */
function markFavorite(qc: QueryClient, item: string, on: boolean) {
  const mark = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(mark);
    if (typeof value !== "object" || value === null) return value;
    const copy = Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, mark(inner)]));
    return copy.id === item && "type" in copy ? { ...copy, favorite: on } : copy;
  };
  qc.setQueriesData({ queryKey: ["music"] }, mark);
}

/** Adds an item to the favourites or takes it away. The heart answers at once, and goes back if it fails. */
export function useMusicFavorite(playerId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ node, on }: { node: MusicNode; on: boolean }) => musicRequest(playerId, { kind: "favorite", item: node.id, on }),
    onMutate: ({ node, on }) => markFavorite(qc, node.id, on),
    onError: (_error, { node, on }) => markFavorite(qc, node.id, !on),
    onSettled: () => {
      // The lists of favourites are read again when they are opened, not under somebody's finger.
      void qc.invalidateQueries({
        queryKey: ["music"],
        refetchType: "none",
        predicate: ({ queryKey }) => queryKey[2] === "library" && queryKey[4] === true,
      });
      void qc.invalidateQueries({ queryKey: ["media-states"] });
    },
  });
}

/** The heart of what plays. The answer says which song it was. */
export function useFavoritePlaying(playerId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) => musicRequest(playerId, { kind: "favoritePlaying", on }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["media-states"] });
      void qc.invalidateQueries({ queryKey: ["music"], refetchType: "none" });
    },
  });
}
