import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  PHOTO_PAGE_SIZE,
  nextPhotoOffset,
  groupPhotosByMonth,
  photoMonthKey,
  photoLibraryState,
  canDeleteInViewer,
  isCameraFileName,
  displayTitle,
  swipeStep,
  wrapIndex,
  resolveStep,
} from "../src/lib/photo-library-view";
import { createSlideshow, slideshowIntervalMs, type SlideshowTimers } from "../src/lib/photo-slideshow";
import { holdForSlideshow, slideshowHeld } from "../src/lib/slideshow-hold";
import { screensaverAllowed } from "../src/lib/screensaver-gate";

/**
 * The Photos page (/photos), redesigned 2026-12. The audit found a library
 * of 230 photos shown as "200 Fotos" with the 30 oldest unreachable, a NAS
 * that was asleep shown as "no photos, connect a source", and no way to
 * walk the viewer but a small glyph. These are the decisions behind the
 * fixes, without a server.
 */

const BERLIN = "Europe/Berlin";

test.describe("paging past the first 200", () => {
  test("the first request starts at 0", () => {
    expect(nextPhotoOffset([], 230)).toBe(0);
  });

  test("a library of 230 asks for a second page, and stops after it", () => {
    // Before: one request, no offset, 200 back, and nothing ever asked again.
    expect(nextPhotoOffset([200], 230)).toBe(200);
    expect(nextPhotoOffset([200, 30], 230)).toBeUndefined();
  });

  test("exactly one full page is the end when the total says so", () => {
    expect(nextPhotoOffset([200], 200)).toBeUndefined();
  });

  test("without a total, a full page is the hint that another follows", () => {
    expect(nextPhotoOffset([PHOTO_PAGE_SIZE], undefined)).toBe(PHOTO_PAGE_SIZE);
    expect(nextPhotoOffset([1], undefined)).toBeUndefined();
  });

  test("an empty page ends the walk even if the total is stale", () => {
    // Photos deleted elsewhere while the grid was being read.
    expect(nextPhotoOffset([200, 0], 230)).toBeUndefined();
  });

  test("the server reads a page by offset, in a stable order, and reports the total", () => {
    const route = readFileSync(join(__dirname, "../src/app/api/photos/route.ts"), "utf8");
    expect(route).toMatch(/params\.get\("offset"\)/);
    expect(route).toMatch(/\.range\(offset, offset \+ limit - 1\)/);
    expect(route).toContain('count: "exact"');
    // A tie on upload time would let a photo show on two pages, or none.
    expect(route).toMatch(/\.order\("id"/);
    expect(route).toMatch(/total[,:]/);
  });

  test("the screensaver and Settings read every page, not the first", () => {
    const source = readFileSync(join(__dirname, "../src/hooks/use-photo-source.ts"), "utf8");
    expect(source).toMatch(/useFamilyPhotos\(source === "upload", \{ all: true \}\)/);
    const settings = readFileSync(join(__dirname, "../src/app/settings/photos/upload-section.tsx"), "utf8");
    expect(settings).toMatch(/useFamilyPhotos\(true, \{ all: true \}\)/);
  });
});

test.describe("month headings", () => {
  const p = (takenAt: string | null, utcOffsetSec?: number | null) => ({ takenAt, utcOffsetSec });

  test("a photo belongs to the family's month when the source gives no offset", () => {
    // 23:30 UTC on 31 October is already 1 November in Berlin.
    expect(photoMonthKey(p("2026-10-31T23:30:00Z"), BERLIN)).toBe("2026-11");
    expect(photoMonthKey(p("2026-10-31T22:30:00Z"), BERLIN)).toBe("2026-10");
  });

  test("a photo with its own offset keeps the month where it was taken", () => {
    // The uploaded library stores a camera clock without an offset as UTC and
    // reads it back at 0: 23:30 on the 31st stays October on a Berlin wall.
    expect(photoMonthKey(p("2026-10-31T23:30:00Z", 0), BERLIN)).toBe("2026-10");
    // Taken in Kyoto (+9 h) at 08:00 on 1 November local time.
    expect(photoMonthKey(p("2026-10-31T23:00:00Z", 9 * 3600), BERLIN)).toBe("2026-11");
  });

  test("runs of a month become one section, in the list's own order, with the viewer's index", () => {
    const photos = [
      p("2026-11-20T10:00:00Z"),
      p("2026-11-02T10:00:00Z"),
      p("2026-10-14T10:00:00Z"),
      p(null),
      p(null),
    ];
    const sections = groupPhotosByMonth(photos, { timeZone: BERLIN, locale: "de" });
    expect(sections.map((s) => [s.key, s.label, s.items.map((i) => i.index)])).toEqual([
      ["2026-11", "November 2026", [0, 1]],
      ["2026-10", "Oktober 2026", [2]],
      ["none", null, [3, 4]],
    ]);
  });

  test("a bare date (a NAS's dc:date) is that day, in any zone", () => {
    // Read as midnight UTC it was 31 October in Los Angeles.
    expect(photoMonthKey({ takenAt: "2026-11-01" }, "America/Los_Angeles")).toBe("2026-11");
    expect(photoMonthKey({ takenAt: "2026-11-01" }, BERLIN)).toBe("2026-11");
  });

  test("headings speak the screen's language", () => {
    const [s] = groupPhotosByMonth([p("2026-11-20T10:00:00Z")], { timeZone: BERLIN, locale: "en" });
    expect(s.label).toBe("November 2026");
    const [z] = groupPhotosByMonth([p("2026-11-20T10:00:00Z")], { timeZone: BERLIN, locale: "zh" });
    expect(z.label).toContain("2026");
    expect(z.label).toContain("11");
  });

  test("a source with no dates at all (Immich) stays one flat grid", () => {
    const sections = groupPhotosByMonth([p(null), p(null)], { timeZone: BERLIN, locale: "de" });
    expect(sections).toHaveLength(1);
    expect(sections[0].label).toBeNull();
    expect(groupPhotosByMonth([], { timeZone: BERLIN, locale: "de" })).toEqual([]);
  });
});

test.describe("loading, failing and a NAS asleep are not 'no photos'", () => {
  const base = { isLoading: false, isError: false, unreachable: false, count: 0, screensaverOnly: false };

  test("a failed request is an error with a retry, not the empty state", () => {
    expect(photoLibraryState({ ...base, isError: true })).toBe("error");
  });

  test("a NAS that does not answer says so", () => {
    expect(photoLibraryState({ ...base, unreachable: true })).toBe("asleep");
    expect(photoLibraryState({ ...base, unreachable: true, isError: true })).toBe("asleep");
  });

  test("loading is its own state", () => {
    expect(photoLibraryState({ ...base, isLoading: true })).toBe("loading");
  });

  test("photos on screen win over a failed refresh", () => {
    expect(photoLibraryState({ ...base, isError: true, count: 12 })).toBe("ready");
  });

  test("an album that is no longer shared says so, unless its photos are still here", () => {
    expect(photoLibraryState({ ...base, notFound: true })).toBe("notFound");
    expect(photoLibraryState({ ...base, notFound: true, count: 3 })).toBe("ready");
  });

  test("really empty, and Unsplash", () => {
    expect(photoLibraryState(base)).toBe("empty");
    expect(photoLibraryState({ ...base, screensaverOnly: true, isError: true })).toBe("screensaverOnly");
  });

  test("the hooks surface failure instead of answering []", () => {
    const dlna = readFileSync(join(__dirname, "../src/hooks/use-dlna.ts"), "utf8");
    const lib = dlna.slice(dlna.indexOf("export function useDlnaLibrary"));
    expect(lib).toContain("unreachable");
    expect(lib).toMatch(/if \(!r\.ok\) throw/);
    const icloud = readFileSync(join(__dirname, "../src/hooks/use-icloud.ts"), "utf8");
    const photos = icloud.slice(icloud.indexOf("export function useIcloudPhotos"));
    expect(photos.slice(0, photos.indexOf("enabled:"))).toMatch(/if \(!r\.ok\) throw/);
  });

  test("the nav entry stays while the source is failing or asleep", () => {
    const count = readFileSync(join(__dirname, "../src/hooks/use-photo-library-count.ts"), "utf8");
    expect(count).toMatch(/state === "error" \|\| state === "asleep"/);
  });
});

test.describe("Delete in the viewer", () => {
  test("only for the family's own library, and never on the wall screen", () => {
    expect(canDeleteInViewer({ source: "upload", isKiosk: false })).toBe(true);
    expect(canDeleteInViewer({ source: "upload", isKiosk: true })).toBe(false);
    for (const source of ["immich", "dlna", "icloud", "unsplash"] as const) {
      expect(canDeleteInViewer({ source, isKiosk: false })).toBe(false);
    }
  });

  test("the server asks a wall screen for the settings PIN before deleting", () => {
    // The kiosk could call DELETE /api/photos/:id directly before: the route
    // checked the family and nothing else.
    const route = readFileSync(join(__dirname, "../src/app/api/photos/[id]/route.ts"), "utf8");
    const del = route.slice(route.indexOf("export async function DELETE"));
    expect(del).toMatch(/\.select\("is_kiosk"\)/);
    expect(del).toContain("requireSettingsUnlock(auth.session)");
    // Before anything is read or removed.
    expect(del.indexOf("requireSettingsUnlock")).toBeLessThan(del.indexOf('.from("family_photos")'));
  });
});

test.describe("names", () => {
  test("camera file names are not titles", () => {
    for (const name of ["IMG_20260114_15320.jpg", "DSC01234.JPG", "PXL_20260301_101500123.jpg", "20260714_101500.jpg", "IMG_4821.HEIC"]) {
      expect(isCameraFileName(name), name).toBe(true);
      expect(displayTitle(name), name).toBeNull();
    }
    for (const name of ["Strandspaziergang am Abend", "Oma 80.jpg", "Weihnachten 2025", "logo.png"]) {
      expect(isCameraFileName(name), name).toBe(false);
    }
    expect(displayTitle("  Weihnachten 2025 ")).toBe("Weihnachten 2025");
    expect(displayTitle(null)).toBeNull();
  });

  test("plurals in every language", () => {
    for (const lang of ["de", "en", "fr", "zh"]) {
      const v = JSON.parse(readFileSync(join(__dirname, "../messages", `${lang}.json`), "utf8")).photosViewer;
      for (const key of ["subtitle", "albumCount"]) {
        expect(v[key], `${lang}.${key}`).toMatch(/\{count, plural,/);
      }
    }
    const de = JSON.parse(readFileSync(join(__dirname, "../messages/de.json"), "utf8")).photosViewer;
    expect(de.subtitle).toContain("one {# Foto}");
    expect(de.albumCount).toContain("one {# Eintrag}");
  });
});

test.describe("viewer gestures", () => {
  test("a swipe left is the next photo, right the previous, a tap or a scroll nothing", () => {
    expect(swipeStep(-120, 10)).toBe(1);
    expect(swipeStep(120, -8)).toBe(-1);
    expect(swipeStep(20, 0)).toBe(0);
    expect(swipeStep(-80, 200)).toBe(0);
  });

  test("it wraps at both ends", () => {
    expect(wrapIndex(229, 1, 230)).toBe(0);
    expect(wrapIndex(0, -1, 230)).toBe(229);
    expect(wrapIndex(0, 1, 0)).toBe(0);
  });
});

test.describe("Slideshow timer", () => {
  function fakeClock() {
    let now = 0;
    let seq = 0;
    const pending = new Map<number, { at: number; fn: () => void }>();
    const timers: SlideshowTimers = {
      setTimeout: (fn, ms) => {
        const id = ++seq;
        pending.set(id, { at: now + ms, fn });
        return id;
      },
      clearTimeout: (h) => {
        pending.delete(h as number);
      },
    };
    const advance = (ms: number) => {
      const end = now + ms;
      for (;;) {
        const next = [...pending.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > end) break;
        pending.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = end;
    };
    return { timers, advance, pending };
  }

  test("advances at the screensaver's interval from the photo on screen", () => {
    const clock = fakeClock();
    let steps = 0;
    const show = createSlideshow(slideshowIntervalMs(10), () => steps++, clock.timers);
    show.start();
    clock.advance(9_999);
    expect(steps).toBe(0);
    clock.advance(1);
    expect(steps).toBe(1);
    clock.advance(30_000);
    expect(steps).toBe(4);
  });

  test("a tap stops it and leaves no timer behind", () => {
    const clock = fakeClock();
    let steps = 0;
    const show = createSlideshow(5_000, () => steps++, clock.timers);
    show.start();
    clock.advance(5_000);
    show.stop();
    expect(show.running).toBe(false);
    expect(clock.pending.size).toBe(0);
    clock.advance(60_000);
    expect(steps).toBe(1);
  });

  test("starting twice does not double the pace", () => {
    const clock = fakeClock();
    let steps = 0;
    const show = createSlideshow(5_000, () => steps++, clock.timers);
    show.start();
    show.start();
    clock.advance(5_000);
    expect(steps).toBe(1);
  });

  test("the interval follows the screensaver setting, with a floor", () => {
    expect(slideshowIntervalMs(30)).toBe(30_000);
    expect(slideshowIntervalMs(1)).toBe(3_000);
    expect(slideshowIntervalMs(undefined)).toBe(30_000);
  });
});

test.describe("the viewer walks the library, not the pages loaded so far", () => {
  test("inside the loaded photos it steps", () => {
    expect(resolveStep({ index: 3, delta: 1, length: 200, hasMore: true })).toEqual({ go: 4 });
    expect(resolveStep({ index: 3, delta: -1, length: 200, hasMore: true })).toEqual({ go: 2 });
  });

  test("past the last loaded photo while more exist, it loads instead of wrapping", () => {
    // "200 von 230", then ›: was "1 von 230".
    expect(resolveStep({ index: 199, delta: 1, length: 200, hasMore: true })).toEqual({ load: true });
    // ‹ on the first: was photo 200 labelled "200 von 230".
    expect(resolveStep({ index: 0, delta: -1, length: 200, hasMore: true })).toEqual({ load: true });
  });

  test("at the library's true end it wraps", () => {
    expect(resolveStep({ index: 229, delta: 1, length: 230, hasMore: false })).toEqual({ go: 0 });
    expect(resolveStep({ index: 0, delta: -1, length: 230, hasMore: false })).toEqual({ go: 229 });
    expect(resolveStep({ index: 0, delta: 1, length: 0, hasMore: false })).toBeNull();
  });
});

test.describe("a running Diashow holds the screensaver and the walk back to Home", () => {
  const quiet = { isIdle: true, skipPath: false, handheld: false, ringingTimer: false, takeoverMessage: false, pendingAssistantActions: 0 };

  test("idle with a Diashow running is not idle enough for the screensaver", () => {
    expect(screensaverAllowed(quiet)).toBe(true);
    expect(screensaverAllowed({ ...quiet, slideshow: true })).toBe(false);
  });

  test("the hold is taken and let go, once per holder", () => {
    expect(slideshowHeld()).toBe(false);
    const a = holdForSlideshow();
    const b = holdForSlideshow();
    expect(slideshowHeld()).toBe(true);
    a();
    a(); // a second release does not let go of b's hold
    expect(slideshowHeld()).toBe(true);
    b();
    expect(slideshowHeld()).toBe(false);
  });

  test("the app passes the hold to both", () => {
    const providers = readFileSync(join(__dirname, "../src/app/providers.tsx"), "utf8");
    expect(providers).toMatch(/useReturnToDashboard\(\{[^}]*!slideshow/);
    expect(providers).toMatch(/screensaverAllowed\(\{[\s\S]*?slideshow,[\s\S]*?\}\)/);
  });
});
