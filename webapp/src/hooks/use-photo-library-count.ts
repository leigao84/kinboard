"use client";

import { usePhotoLibrary } from "./use-photo-library";

/**
 * How many photos the configured source has, for the plugin's nav gating.
 *
 * One photo is asked for: the nav only needs to know whether there are
 * any, and every screen asks at every start. A source that failed, a NAS that
 * is asleep or an iCloud album that is no longer shared counts as "something there": the entry stays, and the page
 * says what is wrong. Before, they hid Photos from the nav as if the family
 * had none.
 */
export function usePhotoLibraryCount(): { count: number | undefined; loading: boolean } {
  const { photos, isLoading, state } = usePhotoLibrary({ first: 1 });
  if (isLoading) return { count: undefined, loading: true };
  return { count: state === "error" || state === "asleep" || state === "notFound" ? Math.max(1, photos.length) : photos.length, loading: false };
}
