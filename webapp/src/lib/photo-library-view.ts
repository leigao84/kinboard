/**
 * The Photos page's decisions, kept pure so e2e/photos-library-view.spec.ts
 * can check them without a server or a browser: where the next page of the
 * library starts, which month heading a photo sits under, which of the
 * page's states to show, whether the viewer offers "Delete", and what a
 * photo is called.
 */

import type { PhotoSourceId } from "@/hooks/use-photo-source";

/** How many photos one request for the uploaded library asks for. */
export const PHOTO_PAGE_SIZE = 200;

/**
 * Where the next page of a paged library starts, or undefined when there is
 * nothing more.
 *
 * `total` is what the server says the whole library holds. Without one (an
 * older server, or a test's stub) a full page is the only hint that another
 * follows. A page that came back empty ends the walk either way: a library
 * that shrank while it was being read must not be asked for the same page
 * forever.
 */
export function nextPhotoOffset(
  pageLengths: readonly number[],
  total: number | null | undefined,
  pageSize: number = PHOTO_PAGE_SIZE,
): number | undefined {
  if (pageLengths.length === 0) return 0;
  const last = pageLengths[pageLengths.length - 1];
  if (last === 0) return undefined;
  const loaded = pageLengths.reduce((sum, n) => sum + n, 0);
  if (typeof total === "number" && Number.isFinite(total)) return loaded < total ? loaded : undefined;
  return last >= pageSize ? loaded : undefined;
}

/** What the month grouping needs of a photo. */
export interface DatedPhoto {
  /** When it was taken, as an ISO instant; null when the source does not say. */
  takenAt: string | null;
  /**
   * The place's own UTC offset in seconds where the source knows it. The
   * uploaded library always does in effect: a camera clock without an
   * offset is stored as if it were UTC, so it is read back at 0.
   */
  utcOffsetSec?: number | null;
}

export interface MonthSection<T> {
  /** "2026-11", or "none" for the photos without a date. */
  key: string;
  /** "November 2026", in the screen's language; null for "none". */
  label: string | null;
  /** The photos, each with its place in the whole list (the viewer's index). */
  items: { photo: T; index: number }[];
}

/**
 * The year and month a photo belongs to, as "YYYY-MM": the month where it
 * was taken when the source says where that was, the family's otherwise.
 * Null without a usable date.
 */
export function photoMonthKey(photo: DatedPhoto, timeZone: string | undefined): string | null {
  if (!photo.takenAt) return null;
  // A bare date ("2026-11-01", a DLNA server's dc:date) is a calendar day,
  // not midnight UTC: converting it would move it into October for a family
  // west of Greenwich.
  if (isDateOnly(photo.takenAt)) return photo.takenAt.slice(0, 7);
  const ms = Date.parse(photo.takenAt);
  if (!Number.isFinite(ms)) return null;
  const offset = photo.utcOffsetSec;
  if (typeof offset === "number" && Number.isFinite(offset)) {
    const d = new Date(ms + offset * 1000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  }
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(new Date(ms));
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  return year && month ? `${year}-${month}` : null;
}

/** "2026-11-01" without a time: a day on the calendar, in no zone. */
export function isDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** "November 2026" for "2026-11", in the given language. */
export function monthHeading(key: string, locale: string): string {
  const [year, month] = key.split("-").map(Number);
  // Noon on the 15th, read in UTC: no zone can move it into another month.
  return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, 15, 12)),
  );
}

/**
 * The grid's month headings: runs of consecutive photos from the same
 * month, in the order the source gave them.
 *
 * Consecutive runs rather than buckets, so a photo's index in the sections
 * is its index in the list the viewer walks: the order is never changed
 * here. The library is sorted newest first, so in practice each month is
 * one run; the photos without a date come last and share one section.
 *
 * A library in which no photo has a date (Immich's list carries none) is
 * one section without a heading: the grid stays flat.
 */
export function groupPhotosByMonth<T extends DatedPhoto>(
  photos: readonly T[],
  { timeZone, locale }: { timeZone: string | undefined; locale: string },
): MonthSection<T>[] {
  const keys = photos.map((p) => photoMonthKey(p, timeZone));
  if (keys.every((k) => k === null)) {
    return photos.length === 0 ? [] : [{ key: "all", label: null, items: photos.map((photo, index) => ({ photo, index })) }];
  }
  const sections: MonthSection<T>[] = [];
  photos.forEach((photo, index) => {
    const key = keys[index] ?? "none";
    const last = sections[sections.length - 1];
    if (last && last.key === key) last.items.push({ photo, index });
    else sections.push({ key, label: key === "none" ? null : monthHeading(key, locale), items: [{ photo, index }] });
  });
  return sections;
}

export type PhotoLibraryState = "loading" | "screensaverOnly" | "asleep" | "notFound" | "error" | "empty" | "ready";

/**
 * Which of the page's states to show.
 *
 * A failed request and a NAS that did not answer are not "no photos": each
 * says what happened and offers a retry, and neither sends anyone to connect
 * a source that is connected. Photos already on screen win over a failed
 * refresh, so a hiccup never blanks a grid somebody is looking at.
 */
export function photoLibraryState(input: {
  isLoading: boolean;
  isError: boolean;
  /** The NAS (DLNA) did not answer; the route says so rather than failing. */
  unreachable: boolean;
  /** Apple no longer knows the connected album. */
  notFound?: boolean;
  count: number;
  screensaverOnly: boolean;
}): PhotoLibraryState {
  if (input.screensaverOnly) return "screensaverOnly";
  if (input.count > 0) return "ready";
  if (input.isLoading) return "loading";
  if (input.unreachable) return "asleep";
  if (input.isError) return "error";
  if (input.notFound) return "notFound";
  return "empty";
}

/**
 * Whether the viewer offers "Delete".
 *
 * Only Tiedenwerk's own library can lose a photo (the other sources belong
 * to a server elsewhere), and never on the family's shared wall screen: a
 * child passing the kitchen must not be one tap and a confirm away from
 * removing a photo for good. Settings -> Photos, behind its PIN, still can.
 */
export function canDeleteInViewer({ source, isKiosk }: { source: PhotoSourceId | undefined; isKiosk: boolean }): boolean {
  return source === "upload" && !isKiosk;
}

/**
 * Whether a title is only a camera's file name ("IMG_20260114_15320.jpg",
 * "DSC01234.JPG", "PXL_20260301_101500123.jpg", "20260714_101500.jpg").
 * Such a name says nothing a person would call the photo, so the page leaves
 * it out instead of printing it under every picture.
 */
export function isCameraFileName(title: string | null | undefined): boolean {
  if (!title) return false;
  const match = /^([^\s/\\]+)\.(jpe?g|png|heic|heif|webp|gif|avif|tiff?|dng|raw|mp4|mov)$/i.exec(title.trim());
  if (!match) return false;
  const stem = match[1];
  return (stem.match(/\d/g)?.length ?? 0) >= 4;
}

/** The title worth showing: the source's, unless it is only a file name. */
export function displayTitle(title: string | null | undefined): string | null {
  const trimmed = title?.trim();
  return trimmed && !isCameraFileName(trimmed) ? trimmed : null;
}

/**
 * Which way a finished touch drag moves the viewer: +1 for the next photo
 * (a swipe to the left), -1 for the previous, 0 for a tap or a mostly
 * vertical drag.
 */
export function swipeStep(dx: number, dy: number, threshold = 50): -1 | 0 | 1 {
  if (Math.abs(dx) < threshold || Math.abs(dx) <= Math.abs(dy) * 1.2) return 0;
  return dx < 0 ? 1 : -1;
}

/**
 * Where a step in the viewer goes, given how much of the library is loaded.
 *
 * Inside the loaded photos: that photo. Past either end while the source
 * has more: load the next page first (`load`), then ask again. Only at the
 * library's true end does it wrap, so neither ›, a swipe nor the Diashow
 * stops at the newest 200 and starts over.
 */
export function resolveStep(input: {
  index: number;
  delta: number;
  length: number;
  hasMore: boolean;
}): { go: number } | { load: true } | null {
  const { index, delta, length, hasMore } = input;
  if (length <= 0) return null;
  const target = index + delta;
  if (target >= 0 && target < length) return { go: target };
  if (hasMore) return { load: true };
  return { go: wrapIndex(index, delta, length) };
}

/** One step through the photos, wrapping at both ends (a wall has no "end of list" cue). */
export function wrapIndex(current: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return (((current + delta) % length) + length) % length;
}
