"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { StickyNote, Plus, Trash2, ChevronRight, Pin } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import Link from "@/components/intent-link";
import { useNotes, usePeople } from "@/hooks";
import { useSetting } from "@/hooks/use-queries";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { drawnStrokesOf, isDrawnNote, notePaperColor, parseNoteDress, pinnedWallNote } from "@/lib/note";
import { boardOrder } from "@/lib/note-board";
import { NoteView } from "@/components/note-canvas";
import { formatDistanceToNow } from "date-fns";
import { useDateFnsLocale } from "@/hooks/use-intl-locale";
import { NoteSheet, useNoteSheet } from "@/components/notes/note-sheet";
import { useNoteActions } from "@/components/notes/use-note-actions";

interface NotesWidgetProps {
  maxItems?: number;
  className?: string;
}

function NotesWidgetSkeleton() {
  const t = useTranslations("notesWidget");
  return (
    <Card aria-label={t("loadingAria")} aria-busy="true">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <Skeleton className="size-5 rounded" />
          <Skeleton className="h-5 w-20" />
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-10 w-3/4 rounded-lg" />
      </CardContent>
    </Card>
  );
}

/**
 * The Notizen card on the classic Home: the board's order (the wall's note
 * first, then pinned, then newest), who wrote each note, and a tap opens the
 * note in the same sheet as /notes. "+" opens that sheet for a new note, and
 * delete asks first and then offers an undo, as everywhere (useNoteActions).
 */
export function NotesWidget({
  maxItems = 4,
  className = "",
}: NotesWidgetProps) {
  const t = useTranslations("notesWidget");
  const tNotes = useTranslations("notes");
  const dateLocale = useDateFnsLocale();
  const { data: notes, isLoading, isError } = useNotes();
  const { data: people } = usePeople();
  const actions = useNoteActions();
  const sheet = useNoteSheet();
  // Drawn notes show their ink here, on the family's paper (Settings → Notes).
  const { data: savedDress } = useSetting<unknown>(SETTINGS_KEYS.familyNote, null);
  const paperColor = notePaperColor(parseNoteDress(savedDress));
  const [showAll, setShowAll] = useState(false);

  if (isLoading) {
    return <NotesWidgetSkeleton />;
  }

  if (isError) {
    return (
      <Card className={`accent-border-top h-full ${className}`}>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 font-display text-lg font-semibold">
            <span className="icon-badge">
              <StickyNote className="size-5 text-primary" strokeWidth={1.75} />
            </span>
            {t("title")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col items-center justify-center py-4 text-muted-foreground">
            <StickyNote className="size-8 mb-2 text-destructive/40" />
            <p className="text-sm">{t("errorMessage")}</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  const allNotes = boardOrder(notes);
  const wallId = pinnedWallNote(allNotes)?.id ?? null;
  const displayNotes = showAll ? allNotes : allNotes.slice(0, maxItems);

  return (
    <TooltipProvider>
      <div>
        <Card className={`accent-border-top h-full ${className}`} data-testid="notes-widget">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2 font-display text-lg font-semibold">
                <span className="icon-badge">
                  <StickyNote className="size-5 text-primary" strokeWidth={1.75} />
                </span>
                {t("title")}
              </CardTitle>
              <div className="flex items-center gap-5">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="hit-44 size-7"
                      onClick={() => sheet.openNew()}
                      aria-label={t("newNoteAria")}
                    >
                      <Plus className="size-4 text-muted-foreground" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>{t("newNoteTooltip")}</p>
                  </TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Link
                      href="/notes"
                      className="hit-44 inline-flex p-1 rounded-lg hover:bg-accent/50 transition-colors"
                      aria-label={t("viewAllAria")}
                    >
                      <ChevronRight className="size-4 text-muted-foreground" />
                    </Link>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>{t("viewAllTooltip")}</p>
                  </TooltipContent>
                </Tooltip>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2">
              {displayNotes.map((note) => {
                const author = note.person_id ? people?.find((p) => p.id === note.person_id) : undefined;
                const drawn = isDrawnNote(note);
                return (
                  <li key={note.id} className="group -mx-1 flex items-start gap-1 rounded-lg transition-colors hover:bg-accent/50">
                    <button
                      type="button"
                      data-testid="notes-widget-row"
                      className="flex min-w-0 flex-1 items-start gap-2 rounded-lg px-2.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                      onClick={() => sheet.openEdit(note)}
                      aria-label={t("noteContentAria", { snippet: drawn ? t("drawnNote") : note.content.slice(0, 50) })}
                    >
                      <span className={`mt-0.5 h-6 w-1 shrink-0 rounded-full ${note.pinned ? "bg-primary" : "bg-primary/30"}`} aria-hidden="true" />
                      <span className="flex min-w-0 flex-1 flex-col">
                        {drawn ? (
                          <NoteView
                            strokes={drawnStrokesOf(note)}
                            paperColor={paperColor}
                            className="block h-auto w-full rounded-sm"
                          />
                        ) : (
                          <span className="line-clamp-2 whitespace-pre-line text-sm leading-relaxed [overflow-wrap:anywhere]">
                            {note.content}
                          </span>
                        )}
                        <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-2xs text-muted-foreground">
                          {note.id === wallId && (
                            <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-primary">
                              <Pin className="size-3 fill-current" aria-hidden="true" />
                              {tNotes("onWall")} ·
                            </span>
                          )}
                          {note.pinned && note.id !== wallId && (
                            <span className="inline-flex shrink-0 items-center gap-1">
                              <Pin className="size-3" aria-hidden="true" />
                              {tNotes("pinnedBadge")} ·
                            </span>
                          )}
                          {author && <span className="max-w-full truncate">{author.name} ·</span>}
                          <span className="shrink-0">
                            {note.created_at && formatDistanceToNow(new Date(note.created_at), { addSuffix: true, locale: dateLocale })}
                          </span>
                        </span>
                      </span>
                    </button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="hit-44 mt-1 size-11 shrink-0 opacity-70 transition-opacity can-hover:opacity-0 can-hover:group-hover:opacity-100 can-hover:group-focus-within:opacity-100"
                      data-testid="notes-widget-delete"
                      onClick={() => actions.askDelete(note)}
                      aria-label={t("deleteAria")}
                    >
                      <Trash2 className="size-4 text-muted-foreground hover:text-destructive" />
                    </Button>
                  </li>
                );
              })}

              {displayNotes.length === 0 && (
                <li>
                  <button
                    type="button"
                    onClick={() => sheet.openNew()}
                    className="flex w-full flex-col items-center justify-center py-6 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <StickyNote className="mb-2 size-8 text-primary/20" aria-hidden="true" />
                    <span className="text-sm">{t("emptyAction")}</span>
                  </button>
                </li>
              )}
            </ul>

            {allNotes.length > maxItems && (
              <button
                onClick={() => setShowAll(!showAll)}
                className="flex min-h-11 items-center justify-center gap-1 mt-3 pt-3 border-t border-border/30 text-sm text-primary hover:text-foreground transition-colors w-full cursor-pointer"
              >
                <span>{showAll ? t("showLess") : t("moreCount", { count: allNotes.length - maxItems })}</span>
                <ChevronRight className={`size-3 transition-transform ${showAll ? "rotate-90" : ""}`} />
              </button>
            )}
          </CardContent>
        </Card>
      </div>

      <NoteSheet sheet={sheet} actions={actions} />
      {actions.deleteDialog}
    </TooltipProvider>
  );
}

export { NotesWidgetSkeleton };
