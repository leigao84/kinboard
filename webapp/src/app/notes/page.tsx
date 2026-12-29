"use client";

import { TYPE } from "@/components/type-scale";
import { useMemo } from "react";
import { useKept } from "@/hooks/use-page-memory";
import { Plus, Search, StickyNote, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { FAB } from "@/components/fab";
import { LoadingStatus } from "@/components/loading-status";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { ErrorState } from "@/components/error-state";
import { useKeyboardShortcuts, useNotes, usePeople, useSwipeNavigation } from "@/hooks";
import { useSetting } from "@/hooks/use-queries";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { notePaperColor, parseNoteDress, pinnedWallNote } from "@/lib/note";
import { boardCounts, boardOrder, noteMatches, type BoardNote } from "@/lib/note-board";
import { NoteCard } from "@/components/notes/note-card";
import { NoteSheet, useNoteSheet } from "@/components/notes/note-sheet";
import { useNoteActions } from "@/components/notes/use-note-actions";

/**
 * The family's notes board. A plain grid in reading order -- the note on
 * the wall first, then the other pinned notes, then the rest, newest first
 * -- with no tilt and no column masonry: CSS columns with a rotated card in
 * each left WebKit (Safari, every iPad) painting the first column only,
 * and read down the columns, so "newest first" ran down one column and up
 * the next. A card opens its note in the sheet, where it is edited, pinned
 * and deleted (delete asks first, then offers an undo).
 */

const GRID = "grid grid-cols-1 items-start gap-4 sm:grid-cols-2 lg:landscape:grid-cols-3";

function NotesSkeleton() {
  return (
    <div className={GRID} aria-hidden="true">
      {[1, 2, 3, 4, 5, 6].map((i) => (
        <Card key={i} className="p-5">
          <Skeleton className="mb-2 h-4 w-full" />
          <Skeleton className="mb-4 h-4 w-3/4" />
          <Skeleton className="h-3 w-1/3" />
        </Card>
      ))}
    </div>
  );
}

export default function NotesPage() {
  useKeyboardShortcuts();
  useSwipeNavigation();

  const t = useTranslations("notes");
  const tCommon = useTranslations("common");
  const { data: notes, isLoading, error, refetch } = useNotes();
  const { data: people } = usePeople();
  const actions = useNoteActions();
  const sheet = useNoteSheet();

  // The family's paper (Settings -> Notes): drawn notes stand on it here as on every surface.
  const { data: savedDress } = useSetting<unknown>(SETTINGS_KEYS.familyNote, null);
  const paperColor = notePaperColor(parseNoteDress(savedDress));

  const [searchQuery, setSearchQuery] = useKept("query", "");

  const all = useMemo(() => (notes ?? []) as BoardNote[], [notes]);
  const ordered = useMemo(
    () => boardOrder(all).filter((n) => noteMatches(n, searchQuery, people)),
    [all, searchQuery, people],
  );
  const wallId = pinnedWallNote(all)?.id ?? null;
  // Nothing is counted until the notes are here: "0 Notizen" while loading,
  // or when loading failed, would be a claim (boardCounts).
  const loaded = !isLoading && !error && notes !== undefined;
  const counts = boardCounts(all, loaded);
  const empty = loaded && all.length === 0;

  return (
    <main id="main-content" className="min-h-page relative overflow-hidden">
      <div className="page-gradient" />

      <div className="relative z-10 mx-auto max-w-6xl p-4 pb-24 safe-area-inset sm:pb-8 md:p-8">
        <PageHeader
          icon={StickyNote}
          title={t("title")}
          backHref="/"
          className="mb-6"
          subtitle={counts ? (
            <span data-testid="notes-summary">
              {t("subtitleCount", { count: counts.total })}
              {counts.pinned > 0 && <> · {t("subtitlePinned", { count: counts.pinned })}</>}
            </span>
          ) : undefined}
          actions={!empty && (
            <Button
              size="sm"
              className="hidden min-h-11 gap-2 sm:inline-flex"
              onClick={() => sheet.openNew()}
            >
              <Plus className="size-4" aria-hidden="true" />
              {t("newButton")}
            </Button>
          )}
        />

        {loaded && all.length > 0 && (
          <div className="mb-6">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                placeholder={t("searchPlaceholder")}
                aria-label={t("searchPlaceholder")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-12 rounded-2xl bg-card pl-10 pr-12 text-base"
              />
              {searchQuery && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="absolute right-0 top-1/2 size-11 -translate-y-1/2"
                  onClick={() => setSearchQuery("")}
                  aria-label={tCommon("searchClear")}
                >
                  <X className="size-4" aria-hidden="true" />
                </Button>
              )}
            </div>
            {searchQuery && (
              <p className="mt-2 px-1 text-xs text-muted-foreground" role="status">
                {t("searchResults", { count: ordered.length, query: searchQuery })}
              </p>
            )}
          </div>
        )}

        {error ? (
          <ErrorState onRetry={refetch} message={t("errorMessage")} />
        ) : !loaded ? (
          <>
            <LoadingStatus />
            <NotesSkeleton />
          </>
        ) : ordered.length === 0 ? (
          searchQuery ? (
            <EmptyState
              icon={Search}
              title={t("emptySearchTitle")}
              description={t("emptySearchDescription", { query: searchQuery })}
              onReset={() => setSearchQuery("")}
            />
          ) : (
            <EmptyState
              icon={StickyNote}
              title={t("emptyTitle")}
              description={t("emptyDescription")}
              action={{ label: t("newButton"), onClick: () => sheet.openNew() }}
            />
          )
        ) : (
          <div className="space-y-6" data-testid="notes-grid">
            {[true, false].map((pinned) => {
              const group = ordered.filter((note) => Boolean(note.pinned) === pinned);
              if (!group.length) return null;
              return (
                <section key={String(pinned)}>
                  <h2 className={`mb-3 flex items-center gap-3 after:h-px after:flex-1 after:bg-border/70 ${TYPE.section}`}>{pinned ? t("subtitlePinned", { count: group.length }) : t("otherNotes")}</h2>
                  <div className={GRID}>
                    {group.map((note) => {
                      const author = note.person_id ? people?.find((p) => p.id === note.person_id) : undefined;
                      return (
                        <NoteCard
                          key={note.id}
                          note={note}
                          author={author}
                          paperColor={paperColor}
                          onWall={note.id === wallId}
                          onOpen={() => sheet.openEdit(note)}
                        />
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* The phone's add button; wider screens have the header's. None while the empty state offers its own. */}
      {!empty && <FAB icon={Plus} onClick={() => sheet.openNew()} ariaLabel={t("fabAria")} className="sm:hidden" />}

      <NoteSheet sheet={sheet} actions={actions} />
      {actions.deleteDialog}
    </main>
  );
}
