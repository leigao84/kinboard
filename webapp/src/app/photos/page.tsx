"use client";

import { TYPE } from "@/components/type-scale";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Images, ChevronLeft, ChevronRight, Loader2, FolderOpen, Upload, CloudOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { PhotoPositionNotice } from "@/components/photo-position-notice";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { usePhotoLibrary, type LibraryPhoto } from "@/hooks/use-photo-library";
import { usePhotoAlbums } from "@/hooks/use-photo-albums";
import { useDeleteFamilyPhoto, usePhotoUploadQueue } from "@/hooks/use-family-photos";
import { useKeyboardShortcuts, useSwipeNavigation } from "@/hooks";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useFamilyDisplayZone } from "@/hooks/use-family-time";
import { useScreensaverSettings } from "@/hooks/use-screensaver-settings";
import { useFamilyStore } from "@/stores/family-store";
import { canDeleteInViewer, isDateOnly, resolveStep } from "@/lib/photo-library-view";
import { ACCEPTED_PHOTO_TYPES } from "@/lib/photo-upload-rules";
import { pickedFromInput, photoType, splitPicked } from "@/lib/photo-folder";
import { countQueue } from "@/lib/photo-upload-queue";
import { UploadProgress } from "@/app/settings/photos/upload-section";
import { PhotoGrid } from "./photo-grid";
import { PhotoViewer } from "./photo-viewer";

/**
 * The album viewer.
 *
 * Until now photos only ever appeared on the idle screen — one at a time, on
 * the screensaver's schedule, with no way back to the one you just missed.
 * This is the deliberate version: a grid by month, a full-screen view you can
 * swipe through, and a slideshow you start yourself.
 *
 * It follows whatever `photo_source` is set to, so it works with the
 * family's own photos, Immich, a DLNA server on the NAS or an iCloud shared
 * album without asking again. With the family's own photos it also adds and
 * deletes them, as Settings -> Photos does.
 *
 * Where you are lives in the address: the album (`album`/`name`, one pair
 * per level) and the open photo (`photo`). So Back on a phone closes the
 * photo, then goes up one album, before it leaves the page, and the Home
 * photo opens here on the photo it was showing.
 */

type Crumb = { id: string; title: string };

/** The marker this page leaves on the history entries it adds. */
const PUSHED = "tiedenwerkPhotos";

function readPath(params: URLSearchParams): Crumb[] {
  const ids = params.getAll("album");
  const names = params.getAll("name");
  return ids.map((id, i) => ({ id, title: names[i] ?? "" }));
}

function photosUrl(path: Crumb[], photo?: string | null): string {
  const params = new URLSearchParams();
  for (const crumb of path) {
    params.append("album", crumb.id);
    params.append("name", crumb.title);
  }
  if (photo) params.set("photo", photo);
  const query = params.toString();
  return query ? `/photos?${query}` : "/photos";
}

function historyMarker(): string | null {
  const state = window.history.state as Record<string, unknown> | null;
  const value = state?.[PUSHED];
  return typeof value === "string" ? value : null;
}

/** Fired after this page changes the address itself; popstate covers Back and Forward. */
const ADDRESS_CHANGED = "tiedenwerk:photos-address";

/**
 * The address's query, as React state.
 *
 * Read from the browser rather than through Next's useSearchParams: Next
 * applies a pushState/replaceState to its router in a transition, and a
 * replace made while the list was refetching (after a delete) was rolled
 * back to the address before it, so the viewer closed on the photo that had
 * just been deleted. The browser's own address has no such lag.
 */
function subscribeToAddress(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(ADDRESS_CHANGED, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(ADDRESS_CHANGED, onChange);
  };
}

/**
 * A new entry, so Back undoes it.
 *
 * Only this page's own marker is passed, never a copy of the current
 * state: Next keeps its router state there, and a call that carries it is
 * taken for one of Next's own. Next adds its state to ours (Next 14.1+,
 * "window.history.pushState"), so its Back still works.
 */
function pushUrl(url: string, kind: "album" | "photo") {
  window.history.pushState({ [PUSHED]: kind }, "", url);
  window.dispatchEvent(new Event(ADDRESS_CHANGED));
}

/** The same entry, changed (keeping its marker): stepping through photos is not a trail to walk back. */
function replaceUrl(url: string) {
  const kind = historyMarker();
  window.history.replaceState(kind ? { [PUSHED]: kind } : {}, "", url);
  window.dispatchEvent(new Event(ADDRESS_CHANGED));
}

export default function PhotosPage() {
  useKeyboardShortcuts();
  useSwipeNavigation();

  const t = useTranslations("photosViewer");
  const tUpload = useTranslations("settings.photos.upload");
  const router = useRouter();
  const intlLocale = useIntlLocale();
  const zone = useFamilyDisplayZone();
  const { photoRotationInterval } = useScreensaverSettings();
  const isKiosk = useFamilyStore((s) => !!s.device?.is_kiosk);

  const search = useSyncExternalStore(
    subscribeToAddress,
    () => (window.location.pathname === "/photos" ? window.location.search : ""),
    () => "",
  );
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const path = useMemo(() => readPath(params), [params]);
  const photoParam = params.get("photo");
  const here = path.length > 0 ? path[path.length - 1] : null;

  const { albums, isLoading: albumsLoading, browsable } = usePhotoAlbums(here?.id ?? "0");
  const library = usePhotoLibrary({ albumId: here?.id });
  const { photos, state, source, total } = library;

  // The open photo, from the address.
  const openAt = useMemo(() => {
    if (!photoParam) return null;
    const i = photos.findIndex((p) => p.id === photoParam);
    return i >= 0 ? i : null;
  }, [photoParam, photos]);

  // A photo asked for by the address (the Home photo) that is not loaded yet
  // is looked for in the next page; one that is nowhere is let go, so the
  // address does not promise a photo that never opens. A page that fails to
  // load ends the look-up (react-query has already retried it): the page
  // says so with a retry, rather than asking again on every render.
  const { hasMore, loadingMore, loadMore, loadMoreFailed } = library;
  const lookupFailed = !!photoParam && openAt === null && loadMoreFailed;
  useEffect(() => {
    if (!photoParam || openAt !== null || state === "loading" || state === "error") return;
    if (loadMoreFailed) return;
    if (hasMore) {
      if (!loadingMore) loadMore();
      return;
    }
    replaceUrl(photosUrl(path));
  }, [photoParam, openAt, state, hasMore, loadingMore, loadMoreFailed, loadMore, path]);

  const openPhoto = (index: number) => {
    const photo = photos[index];
    if (photo) pushUrl(photosUrl(path, photo.id), "photo");
  };

  // A step past the photos loaded so far: the next page is read first, and
  // the step lands once it is in (lib/photo-library-view.ts resolveStep).
  // Wrapping happens only at the library's true end: on a wall display there
  // is no scrollbar to say the end is reached, and stopping dead reads as a
  // broken button.
  const [pendingStep, setPendingStep] = useState<{ from: string; delta: number } | null>(null);
  const applyStep = useCallback(
    (fromIndex: number, delta: number): boolean => {
      const to = resolveStep({ index: fromIndex, delta, length: photos.length, hasMore });
      if (!to) return true;
      if ("go" in to) {
        const next = photos[to.go];
        if (next) replaceUrl(photosUrl(path, next.id));
        return true;
      }
      return false;
    },
    [photos, hasMore, path],
  );
  const step = useCallback(
    (delta: number) => {
      if (openAt === null) return;
      if (applyStep(openAt, delta)) {
        setPendingStep(null);
        return;
      }
      setPendingStep({ from: photos[openAt].id, delta });
      loadMore();
    },
    [openAt, photos, applyStep, loadMore],
  );
  useEffect(() => {
    if (!pendingStep) return;
    const from = photos.findIndex((p) => p.id === pendingStep.from);
    // Gone (deleted, or the viewer moved on by hand), or the page failed:
    // the step is dropped, and the viewer stays on the photo it shows.
    if (from < 0 || openAt !== from || loadMoreFailed) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the step it waited for is void
      setPendingStep(null);
      return;
    }
    if (applyStep(from, pendingStep.delta)) setPendingStep(null);
    else if (!loadingMore) loadMore();
  }, [pendingStep, photos, openAt, loadMoreFailed, loadingMore, applyStep, loadMore]);

  const closePhoto = useCallback(() => {
    if (historyMarker() === "photo") window.history.back();
    else replaceUrl(photosUrl(path));
  }, [path]);

  const openAlbum = (album: Crumb) => pushUrl(photosUrl([...path, album]), "album");
  const upTo = (depth: number) => {
    // One level up the way it came: Back, so the browser's own Back agrees.
    if (depth === path.length - 1 && historyMarker() === "album") window.history.back();
    else replaceUrl(photosUrl(path.slice(0, depth)));
  };

  const returnFocus = useCallback((photoId: string) => {
    const tile = document.querySelector<HTMLElement>(`[data-photo-id="${CSS.escape(photoId)}"]`);
    if (!tile) return;
    tile.focus({ preventScroll: true });
    tile.scrollIntoView({ block: "nearest" });
  }, []);

  const formatDate = useCallback(
    (photo: LibraryPhoto) => {
      if (!photo.date) return null;
      const ms = Date.parse(photo.date);
      if (!Number.isFinite(ms)) return null;
      // Where it was taken when the source says (see photoMonthKey), the
      // family's day otherwise.
      // A bare date (a DLNA dc:date) is that day on the calendar, in no zone.
      const offset = isDateOnly(photo.date) ? 0 : photo.date === photo.takenAt ? photo.utcOffsetSec : null;
      if (typeof offset === "number") {
        return new Intl.DateTimeFormat(intlLocale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(ms + offset * 1000));
      }
      return new Intl.DateTimeFormat(intlLocale, { dateStyle: "long", timeZone: zone }).format(new Date(ms));
    },
    [intlLocale, zone],
  );

  // The family's own library: add here, and delete from the viewer.
  const ownLibrary = source === "upload";
  const canDelete = canDeleteInViewer({ source, isKiosk });
  const remove = useDeleteFamilyPhoto();
  const { queue, snapshot } = usePhotoUploadQueue();
  const filesRef = useRef<HTMLInputElement>(null);
  const pick = () => filesRef.current?.click();
  const onPicked = (input: HTMLInputElement) => {
    const { photos: found, ignored } = splitPicked(pickedFromInput(input.files));
    input.value = "";
    if (found.length === 0 && ignored === 0) return;
    void queue.add(
      found.map((p) => ({ file: p.file, path: p.path, type: photoType(p.file) })),
      ignored,
    );
  };

  const deletePhoto = async (photo: LibraryPhoto) => {
    const index = photos.findIndex((p) => p.id === photo.id);
    await remove.mutateAsync(photo.id);
    // The next photo takes its place; the last one closes the viewer.
    const rest = photos.filter((p) => p.id !== photo.id);
    if (rest.length === 0) closePhoto();
    else replaceUrl(photosUrl(path, rest[Math.min(index, rest.length - 1)].id));
  };

  const showAlbums = !albumsLoading && (browsable || path.length > 0) && albums.length > 0;
  const showUploads = ownLibrary && snapshot.items.length + snapshot.ignored > 0;
  // The count only once there is one to give: "0 photos" next to "loading"
  // and above every empty or error state said nothing true.
  // Only a total that is the library's: a DLNA folder is counted once its
  // last page is in, not as "200" while more are unread.
  const subtitle = state === "ready" && library.totalKnown ? t("subtitle", { count: total }) : undefined;

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 relative safe-area-inset">
      <div className="relative z-10 mx-auto flex w-full max-w-6xl flex-col gap-6">
        <PageHeader
          backHref="/"
          icon={Images}
          title={t("title")}
          subtitle={subtitle}
          actions={
            ownLibrary ? (
              <Button size="sm" onClick={pick} className="min-h-11 gap-2" data-testid="photos-add">
                <Upload className="size-4" aria-hidden />
                {t("add")}
              </Button>
            ) : undefined
          }
        />
        {ownLibrary && (
          <input
            ref={filesRef}
            type="file"
            multiple
            accept={ACCEPTED_PHOTO_TYPES.join(",")}
            className="hidden"
            data-testid="photos-add-input"
            onChange={(e) => onPicked(e.currentTarget)}
          />
        )}

        {showUploads && (
          <Card className="p-4">
            <UploadProgress
              snapshot={snapshot}
              counts={countQueue(snapshot.items)}
              onRetry={(id) => void queue.retry(id)}
              onRetryAll={() => void queue.retryFailed()}
              onClear={() => queue.clearFinished()}
            />
            <div className="mt-3 space-y-1">
              <p className="text-xs text-muted-foreground" data-testid="photo-display-copy">{tUpload("displayCopy")}</p>
              <PhotoPositionNotice />
            </div>
          </Card>
        )}

        {/* The way back up: one row with a real target, not underlined crumbs. */}
        {path.length > 0 && (
          <nav aria-label={t("albumsNav")} className="-mt-2">
            <Button
              variant="ghost"
              className="min-h-11 max-w-full gap-1 px-2 text-muted-foreground hover:text-foreground"
              onClick={() => upTo(path.length - 1)}
              data-testid="photos-album-back"
            >
              <ChevronLeft className="size-5 shrink-0" aria-hidden />
              <span className="truncate">
                {path.length > 1 ? path[path.length - 2].title || t("albumsNav") : t("allAlbums")}
              </span>
            </Button>
            {/* The album's whole name, wrapped: a long one ("Sommerurlaub 2026 an
                der Nordsee mit Oma, Opa und …") is what tells it apart. */}
            <h2 className={`mt-1 px-1 [overflow-wrap:anywhere] ${TYPE.section}`} aria-current="page">
              {here?.title || t("albumsNav")}
            </h2>
          </nav>
        )}

        {state === "loading" && (
          <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground" role="status">
            <Loader2 className="size-5 animate-spin" aria-hidden />
            {t("loading")}
          </div>
        )}

        {/* A ?photo= link whose page would not load: said once, with a retry. */}
        {lookupFailed && state === "ready" && (
          <ErrorState title={t("errorTitle")} message={t("errorBody")} onRetry={loadMore} retryLabel={t("retry")} />
        )}

        {state === "error" && (
          <ErrorState title={t("errorTitle")} message={t("errorBody")} onRetry={library.retry} retryLabel={t("retry")} />
        )}

        {state === "asleep" && (
          <ErrorState
            icon={CloudOff}
            title={t("asleepTitle")}
            message={t("asleepBody")}
            onRetry={library.retry}
            retryLabel={t("retry")}
          />
        )}

        {state === "notFound" && (
          <ErrorState
            icon={CloudOff}
            title={t("albumGoneTitle")}
            message={t("albumGoneBody")}
            onRetry={library.retry}
            retryLabel={t("retry")}
          />
        )}

        {state === "screensaverOnly" && (
          <EmptyState
            icon={Images}
            title={t("screensaverOnlyTitle")}
            description={t("screensaverOnlyBody")}
            action={{ label: t("emptyAction"), onClick: () => router.push("/settings/photos"), variant: "outline" }}
          />
        )}

        {/* Albums, when the source has them. Shown alongside the photos rather
            than instead of them: a DLNA folder routinely holds both. One
            column on a phone, where two cut every name to eight letters. */}
        {showAlbums && state !== "asleep" && state !== "error" && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="photo-albums">
            {albums.map((album) => (
              <button
                key={album.id}
                type="button"
                onClick={() => openAlbum({ id: album.id, title: album.title })}
                className="flex min-h-14 items-center gap-3 rounded-2xl border border-border bg-card p-4 text-left transition-colors hover:bg-accent"
              >
                <FolderOpen className="size-11 shrink-0 rounded-xl bg-primary/10 p-2.5 text-primary" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className={`block [overflow-wrap:anywhere] ${TYPE.rowTitle}`}>{album.title}</span>
                  {album.count != null && (
                    <span className={`block ${TYPE.meta}`}>{t("albumCount", { count: album.count })}</span>
                  )}
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            ))}
          </div>
        )}

        {/* Two different empty states. Inside an album, "no photos here" is the
            truth; the top-level one invites you to add photos or connect a
            source, and saying that while a source is plainly connected reads as
            a broken app. */}
        {state === "empty" && albums.length === 0 && path.length > 0 && (
          <EmptyState
            icon={FolderOpen}
            title={t("emptyAlbumTitle")}
            description={t("emptyAlbumBody")}
            action={{ label: t("allAlbums"), onClick: () => upTo(0), variant: "outline" }}
          />
        )}

        {state === "empty" && albums.length === 0 && path.length === 0 && (
          ownLibrary ? (
            <EmptyState
              icon={Images}
              title={t("emptyTitle")}
              description={t("emptyUploadBody")}
              action={{ label: t("add"), onClick: pick, variant: "default" }}
            />
          ) : (
            <EmptyState
              icon={Images}
              title={t("emptyTitle")}
              description={t("emptyBody")}
              action={{ label: t("emptyAction"), onClick: () => router.push("/settings/photos"), variant: "outline" }}
            />
          )
        )}

        {state === "ready" && (
          <PhotoGrid
            photos={photos}
            timeZone={zone}
            locale={intlLocale}
            formatDate={formatDate}
            onOpen={openPhoto}
            hasMore={hasMore}
            loadingMore={loadingMore}
            onLoadMore={loadMore}
          />
        )}
      </div>

      <PhotoViewer
        photos={photos}
        index={openAt}
        total={total}
        formatDate={formatDate}
        onStep={step}
        onClose={closePhoto}
        onReturnFocus={returnFocus}
        canDelete={canDelete}
        onDelete={deletePhoto}
        intervalSeconds={photoRotationInterval}
      />
    </main>
  );
}
