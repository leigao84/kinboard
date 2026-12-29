"use client";

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useFamilyStore } from "@/stores/family-store";
import { sha256Hex } from "@/lib/sha256";
import {
  PhotoUploadQueue,
  countQueue,
  isRejectReason,
  warnWhileUploading,
  type UploadOutcome,
} from "@/lib/photo-upload-queue";
import { PHOTO_PAGE_SIZE, nextPhotoOffset } from "@/lib/photo-library-view";

/**
 * The uploaded photo library. RFC-009.
 *
 * Shaped like use-dlna / use-icloud so the screensaver and the Photos page
 * treat it as one more source. What is different is that Tiedenwerk owns these
 * photos, so this hook also uploads and deletes.
 */

export interface FamilyPhoto {
  id: string;
  /** Signed, and good for an hour — see /api/photos. */
  url: string | null;
  /** In the size a screen shows it; missing from an older server's answer. */
  screenUrl?: string | null;
  thumbnailUrl: string | null;
  /** Post-rotation, so it is the shape the photo actually renders at. */
  width: number | null;
  height: number | null;
  takenAt: string | null;
  /** The camera clock's UTC offset, when the photo said; null otherwise. */
  takenAtUtcOffsetSec: number | null;
  /** Where it was taken, as a name — only when the family turned place names on. */
  locationName: string | null;
  uploadedAt: string;
  byteSize: number;
}

interface FamilyPhotoPage {
  photos: FamilyPhoto[];
  /** The whole library's size; missing from an older server's answer. */
  total?: number;
}

/**
 * The library, a page at a time (lib/photo-library-view.ts PHOTO_PAGE_SIZE).
 *
 * One query for every reader: the Photos page asks for the next page as
 * its grid scrolls; the screensaver and Settings pass `all` and read every
 * page, so neither stops at the newest 200 again. `data` is the pages
 * flattened, with the library's real total and its size on disk (the size
 * counts the pages read, which with `all` is the whole library).
 */
export function useFamilyPhotos(
  enabled = true,
  { all = false, pageSize = PHOTO_PAGE_SIZE }: { all?: boolean; pageSize?: number } = {},
) {
  const { family } = useFamilyStore();

  const query = useInfiniteQuery({
    // A smaller first page (the nav entry's 1, the Home photo's 12) is a
    // query of its own under the same prefix, so an upload or a delete
    // refreshes it too.
    queryKey: pageSize === PHOTO_PAGE_SIZE ? ["family-photos", family?.id] : ["family-photos", family?.id, "first", pageSize],
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<FamilyPhotoPage> => {
      // family_id first: specs stub this route by that prefix.
      const res = await fetch(`/api/photos?family_id=${family!.id}&limit=${pageSize}&offset=${pageParam}`);
      if (!res.ok) throw new Error("Failed to load photos");
      return res.json();
    },
    getNextPageParam: (last, pages) =>
      nextPhotoOffset(
        pages.map((p) => p.photos.length),
        pages[0]?.total ?? last.total,
        pageSize,
      ),
    enabled: enabled && !!family?.id,
    // The URLs expire after an hour; refetching well inside that keeps a wall
    // panel that never reloads from slowly filling with dead images. Every
    // page read so far is refetched, so none of them goes stale either.
    staleTime: 30 * 60 * 1000,
    refetchInterval: 30 * 60 * 1000,
  });

  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = query;
  useEffect(() => {
    if (all && hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [all, hasNextPage, isFetchingNextPage, isError, fetchNextPage]);

  const pages = query.data?.pages;
  const data = useMemo(() => {
    if (!pages) return undefined;
    // A photo uploaded between two page reads shifts the rest down by one,
    // and the next page then starts with the last of this one: shown once.
    // One deleted elsewhere in between shifts them up, and a photo is
    // skipped until the next refetch, which reads every page again.
    const seen = new Set<string>();
    const photos: FamilyPhoto[] = [];
    for (const page of pages) {
      for (const photo of page.photos) {
        if (seen.has(photo.id)) continue;
        seen.add(photo.id);
        photos.push(photo);
      }
    }
    const total = Math.max(pages[0]?.total ?? photos.length, photos.length);
    const totalBytes = photos.reduce((sum, p) => sum + Number(p.byteSize ?? 0), 0);
    return { photos, total, totalBytes };
  }, [pages]);

  return {
    data,
    isLoading: query.isLoading,
    isError: query.isError,
    hasNextPage: !!hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError: query.isFetchNextPageError,
    fetchNextPage,
    refetch: query.refetch,
  };
}

/**
 * One upload through /api/photos/upload, as the folder drop's queue wants it
 * (lib/photo-upload-queue.ts): done, duplicate or rejected, and a throw for
 * anything worth retrying.
 */
export async function uploadFamilyPhoto(familyId: string, file: File, type: string): Promise<UploadOutcome> {
  // An empty File.type (an .avif on older Windows) is filled from the
  // extension (lib/photo-folder.ts); the route checks it and decodes the
  // bytes either way.
  const body = new FormData();
  body.append("photo", type && type !== file.type ? new File([file], file.name, { type }) : file);
  body.append("family_id", familyId);

  const res = await fetch("/api/photos/upload", { method: "POST", body });
  if (res.ok) return { kind: "done" };
  const payload = (await res.json().catch(() => ({}))) as { error?: unknown; filled?: unknown };
  if (res.status === 409 && payload.error === "duplicate") {
    // A photo already in the library that this file gave a date or place.
    return { kind: "duplicate", filled: Array.isArray(payload.filled) && payload.filled.length > 0 };
  }
  if (res.status === 415 && isRejectReason(payload.error)) return { kind: "rejected", reason: payload.error };
  throw new Error(typeof payload.error === "string" ? payload.error : `http_${res.status}`);
}

/** Whether the family's library already holds a photo with this hash. */
export async function familyPhotoExists(familyId: string, hash: string): Promise<boolean> {
  const res = await fetch("/api/photos/duplicates", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ family_id: familyId, hashes: [hash] }),
  });
  if (!res.ok) throw new Error(`http_${res.status}`);
  const { existing } = (await res.json()) as { existing?: string[] };
  return Array.isArray(existing) && existing.includes(hash);
}

let sharedQueue: PhotoUploadQueue | null = null;

/**
 * The page's one upload queue. Module-level, so a run carries on when the
 * person opens another settings page and is still there when they come back.
 * Uploads go to whichever family this screen is in at the time.
 */
function getQueue(): PhotoUploadQueue {
  if (!sharedQueue) {
    const familyId = () => {
      const id = useFamilyStore.getState().family?.id;
      if (!id) throw new Error("no_family");
      return id;
    };
    sharedQueue = new PhotoUploadQueue({
      hash: async (file) => sha256Hex(await file.arrayBuffer()),
      exists: (hash) => familyPhotoExists(familyId(), hash),
      upload: (file, type) => uploadFamilyPhoto(familyId(), file, type),
    });
    if (typeof window !== "undefined") warnWhileUploading(sharedQueue, window);
  }
  return sharedQueue;
}

/**
 * The folder drop's queue, for a component. The library list is refreshed
 * as photos arrive — every tenth, and once more when the run ends — rather
 * than after each one, which would re-sign the whole library 500 times for a
 * folder of 500.
 */
export function usePhotoUploadQueue() {
  const queue = getQueue();
  const snapshot = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot);
  const { family } = useFamilyStore();
  const queryClient = useQueryClient();

  const done = countQueue(snapshot.items).done;
  const lastRefresh = useRef(done);
  useEffect(() => {
    if (done === lastRefresh.current) return;
    if (!snapshot.running || done - lastRefresh.current >= 10) {
      lastRefresh.current = done;
      queryClient.invalidateQueries({ queryKey: ["family-photos", family?.id] });
    }
  }, [done, snapshot.running, queryClient, family?.id]);

  return { queue, snapshot };
}

export function useDeleteFamilyPhoto() {
  const { family } = useFamilyStore();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      if (!family?.id) throw new Error("No family");
      const res = await fetch(`/api/photos/${id}?family_id=${family.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("delete_failed");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["family-photos", family?.id] });
    },
  });
}
