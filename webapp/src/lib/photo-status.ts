import type { PhotoSourceId } from "@/hooks/use-photo-source";

/** Whether the photo source the family chose has what it needs to show photos. */
export function photoSourceReady(
  source: PhotoSourceId,
  has: { immich: boolean; unsplash: boolean; dlna: boolean; icloud: boolean; uploadedPhotos: number },
): boolean {
  return source === "upload" ? has.uploadedPhotos > 0 : has[source] === true;
}
