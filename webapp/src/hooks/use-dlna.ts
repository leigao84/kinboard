"use client";

import { useMemo } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFamilyStore } from "@/stores/family-store";
import { photoRefetchInterval } from "@/lib/photo-refetch";
import { isPinRequired, relockSettings } from "@/lib/pin-session";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { ANNOUNCE_FAILURE } from "@/lib/app-query-client";

/**
 * The family's DLNA photo source.
 *
 * Shaped like use-immich.ts on purpose — status / albums / photos / save /
 * test / disconnect — so the settings page and the screensaver treat the two
 * sources the same way. Unlike Immich there is no credential, so the settings
 * blob is plain (see lib/dlna-settings.ts).
 */

export interface DlnaSettings {
  description_url: string;
  control_url: string;
  friendly_name: string;
  selected_container?: string;
  selected_container_title?: string;
}

export interface DlnaContainer {
  id: string;
  title: string;
  childCount: number | null;
}

export interface DlnaPhoto {
  id: string;
  title: string;
  /** Already proxied through /api/dlna/image. */
  url: string;
  thumbnailUrl: string | null;
  mimeType: string | null;
  resolution: string | null;
  date: string | null;
}

export function useDlnaStatus() {
  const { family } = useFamilyStore();

  return useQuery({
    queryKey: ["dlna-settings", family?.id],
    queryFn: async (): Promise<DlnaSettings | null> => {
      if (!family?.id) return null;
      const r = await fetch(
        `/api/settings?family_id=${family.id}&key=${SETTINGS_KEYS.dlna}`,
      );
      // A read that failed is not "no NAS connected".
      if (!r.ok) throw new Error(`dlna_settings_${r.status}`);
      const data = (await r.json()) as { value?: DlnaSettings | null };
      return data.value ?? null;
    },
    enabled: !!family?.id,
  });
}

/**
 * The containers inside one container.
 *
 * `objectId` walks the tree — DLNA has folders, not albums, and every server
 * arranges them differently, so the settings page lets the owner descend
 * rather than guessing where the photos are.
 */
export function useDlnaContainers(objectId = "0", enabled = true) {
  const { family } = useFamilyStore();

  return useQuery({
    queryKey: ["dlna-containers", family?.id, objectId],
    queryFn: async (): Promise<{ containers: DlnaContainer[]; photoCount: number }> => {
      if (!family?.id) return { containers: [], photoCount: 0 };
      const r = await fetch(
        `/api/dlna/albums?family_id=${family.id}&object_id=${encodeURIComponent(objectId)}`,
      );
      if (!r.ok) return { containers: [], photoCount: 0 };
      return r.json();
    },
    enabled: enabled && !!family?.id,
  });
}

export function useDlnaPhotos(
  limit = 50,
  random = false,
  enabled = true,
  /** Browse this container instead of the one saved in settings. */
  objectId?: string,
) {
  const { family } = useFamilyStore();

  return useQuery({
    queryKey: ["dlna-photos", family?.id, limit, random, objectId],
    queryFn: async (): Promise<DlnaPhoto[]> => {
      if (!family?.id) return [];
      const params = new URLSearchParams({
        family_id: family.id,
        limit: String(limit),
        random: String(random),
      });
      if (objectId) params.append("object_id", objectId);
      const r = await fetch(`/api/dlna/photos?${params}`);
      // Errors, not []: an empty answer would replace the photos on screen,
      // and a NAS that was asleep is asked again in minutes, not in an hour.
      if (!r.ok) throw new Error(`dlna_photos_${r.status}`);
      const data = (await r.json()) as { photos?: DlnaPhoto[]; unreachable?: boolean };
      if (data.unreachable) throw new Error("dlna_unreachable");
      return data.photos ?? [];
    },
    enabled: enabled && !!family?.id,
    // The LAN server is fast and its contents change when someone drops files
    // on the NAS; an hour is plenty stale for a screensaver. The interval is
    // what refetches on a wall nobody touches, and deals it other photos.
    staleTime: 60 * 60 * 1000,
    refetchInterval: photoRefetchInterval(60 * 60 * 1000),
  });
}

interface DlnaLibraryPage {
  photos: DlnaPhoto[];
  /** The route answers "no photos, because the server did not answer" rather than failing. */
  unreachable?: boolean;
  nextOffset?: number | null;
}

/**
 * A folder's photos for the Photos page, in the server's order, a page at a
 * time.
 *
 * Unlike useDlnaPhotos (the screensaver's shuffled handful) this keeps what
 * the route says about a server that did not answer, and a failed request
 * is an error rather than []: the page tells "the NAS is asleep" and "that
 * did not work" apart from "this folder is empty", and keeps its nav entry.
 */
export function useDlnaLibrary(objectId: string | undefined, enabled = true, pageSize = 200) {
  const { family } = useFamilyStore();

  const query = useInfiniteQuery({
    queryKey: ["dlna-library", family?.id, objectId, pageSize],
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<DlnaLibraryPage> => {
      const params = new URLSearchParams({
        family_id: family!.id,
        limit: String(pageSize),
        random: "false",
        offset: String(pageParam),
      });
      if (objectId) params.append("object_id", objectId);
      const r = await fetch(`/api/dlna/photos?${params}`);
      if (!r.ok) throw new Error(`dlna_photos_${r.status}`);
      return r.json();
    },
    getNextPageParam: (last) => (typeof last.nextOffset === "number" ? last.nextOffset : undefined),
    enabled: enabled && !!family?.id,
    staleTime: 60 * 60 * 1000,
  });

  const pages = query.data?.pages;
  const data = useMemo(() => {
    if (!pages) return undefined;
    return {
      photos: pages.flatMap((p) => p.photos ?? []),
      // The latest answer decides: a NAS that woke up since is awake.
      unreachable: pages[pages.length - 1]?.unreachable === true,
    };
  }, [pages]);

  return {
    data,
    isLoading: query.isLoading,
    isError: query.isError,
    hasNextPage: !!query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    isFetchNextPageError: query.isFetchNextPageError,
    fetchNextPage: query.fetchNextPage,
    refetch: query.refetch,
  };
}

/** Probe a description URL before saving it. */
export function useTestDlnaConnection() {
  const { family } = useFamilyStore();

  return useMutation({
    mutationFn: async (
      descriptionUrl: string,
    ): Promise<{ ok: boolean; friendlyName?: string; controlUrl?: string }> => {
      if (!family?.id) throw new Error("No family");
      const r = await fetch("/api/dlna/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ family_id: family.id, description_url: descriptionUrl }),
      });
      if (await isPinRequired(r)) relockSettings();
      if (!r.ok) return { ok: false };
      return r.json();
    },
  });
}

export function useSaveDlnaSettings() {
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();

  return useMutation({
    meta: ANNOUNCE_FAILURE,
    mutationFn: async (settings: DlnaSettings) => {
      if (!family?.id) throw new Error("No family");
      const r = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          family_id: family.id,
          key: SETTINGS_KEYS.dlna,
          value: settings,
        }),
      });
      if (!r.ok) throw new Error("Failed to save DLNA settings");
      return r.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["dlna-settings"] });
      queryClient.invalidateQueries({ queryKey: ["dlna-containers"] });
      queryClient.invalidateQueries({ queryKey: ["dlna-photos"] });
      queryClient.invalidateQueries({ queryKey: ["dlna-library"] });
    },
  });
}

export function useDisconnectDlna() {
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();

  return useMutation({
    meta: ANNOUNCE_FAILURE,
    mutationFn: async () => {
      if (!family?.id) throw new Error("No family");
      const r = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          family_id: family.id,
          key: SETTINGS_KEYS.dlna,
          value: null,
        }),
      });
      if (!r.ok) throw new Error("Failed to disconnect");
      return r.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["dlna-settings"] });
      queryClient.invalidateQueries({ queryKey: ["dlna-photos"] });
      queryClient.invalidateQueries({ queryKey: ["dlna-library"] });
    },
  });
}
