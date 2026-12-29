"use client";

import { useTranslations } from "next-intl";
import { formatDistanceToNow } from "date-fns";
import { Pin, Plus, StickyNote, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useNotes, usePeople } from "@/hooks";
import { useSetting } from "@/hooks/use-queries";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { drawnStrokesOf, isDrawnNote, notePaperColor, parseNoteDress, pinnedWallNote } from "@/lib/note";
import { boardOrder } from "@/lib/note-board";
import { NoteView } from "@/components/note-canvas";
import { NoteSheet, useNoteSheet } from "@/components/notes/note-sheet";
import { useNoteActions } from "@/components/notes/use-note-actions";
import type { Note } from "@/types/database";
import { CountBadge, HOME_ROW_BUTTON, HomeEmptyLine, HomeList, TARGET_H, TARGET_SQ } from "./list-shared";
import type { HomeWidgetProps } from "./shared";
import { HomeCard } from "./frame";
import { useDateFnsLocale } from "@/hooks/use-intl-locale";

const keyOf = (n: Note) => n.id;

/**
 * The family's notes in the board's order (the wall's note first, then
 * pinned, then newest), as many as fit, each with who wrote it. A tap opens
 * the note in the same sheet as /notes; "+" opens it for a new one. The 48px
 * delete asks first and then offers an undo, as the classic card does
 * (useNoteActions). "+n" and the title open /notes.
 */
export function NotesHomeWidget({ editing }: HomeWidgetProps) {
  const t = useTranslations("notesWidget");
  const tNotes = useTranslations("notes");
  const dateLocale = useDateFnsLocale();
  const { data: notes, isError } = useNotes();
  const { data: people } = usePeople();
  // Drawn notes show their ink here, on the family's paper (Settings → Notes).
  const { data: savedDress } = useSetting<unknown>(SETTINGS_KEYS.familyNote, null);
  const paperColor = notePaperColor(parseNoteDress(savedDress));
  const actions = useNoteActions();
  const sheet = useNoteSheet();

  const all = boardOrder(notes);
  const wallId = pinnedWallNote(all)?.id ?? null;

  const renderItem = (note: Note) => {
    const author = note.person_id ? people?.find((p) => p.id === note.person_id) : undefined;
    const drawn = isDrawnNote(note);
    return (
      <div className={HOME_ROW_BUTTON}>
        <button
          type="button"
          data-testid="home-note-row"
          className={`${TARGET_H} min-w-0 flex-1 py-[0.3em] text-left`}
          onClick={() => sheet.openEdit(note)}
          aria-label={t("noteContentAria", { snippet: drawn ? t("drawnNote") : note.content.slice(0, 50) })}
        >
          {/* At most three lines: the rest is in the sheet. A drawn note
              shows its ink across the widget, on the family's paper. */}
          {drawn ? (
            <NoteView
              strokes={drawnStrokesOf(note)}
              paperColor={paperColor}
              className="block h-auto w-full rounded-sm"
            />
          ) : (
            <span className="line-clamp-3 whitespace-pre-line [overflow-wrap:anywhere] home-body leading-snug">{note.content}</span>
          )}
          <span className="flex min-w-0 flex-wrap items-center gap-x-[0.3em] home-meta text-muted-foreground">
            {note.id === wallId && (
              <span className="inline-flex shrink-0 items-center gap-[0.2em] font-semibold text-primary">
                <Pin className="size-[0.9em] fill-current" aria-hidden="true" />
                {tNotes("onWall")} ·
              </span>
            )}
            {note.pinned && note.id !== wallId && (
              <span className="inline-flex shrink-0 items-center gap-[0.2em]">
                <Pin className="size-[0.9em]" aria-hidden="true" />
                {tNotes("pinnedBadge")} ·
              </span>
            )}
            {author && <span className="max-w-full truncate">{author.name} ·</span>}
            <span className="shrink-0">
              {note.created_at && formatDistanceToNow(new Date(note.created_at), { addSuffix: true, locale: dateLocale })}
            </span>
          </span>
        </button>
        <Button
          variant="ghost"
          size="icon"
          className={TARGET_SQ}
          onClick={() => actions.askDelete(note)}
          aria-label={t("deleteAria")}
        >
          <Trash2 className="size-[0.9em] text-muted-foreground" />
        </Button>
      </div>
    );
  };

  return (
    <>
      <HomeCard list
        testId="home-widget-notes"
        icon={StickyNote}
        title={t("title")}
        href="/notes"
        badge={<CountBadge count={all.length} />}
        editing={editing}
        right={
          <Button variant="ghost" size="icon" className={TARGET_SQ} onClick={() => sheet.openNew()} aria-label={t("newNoteAria")}>
            <Plus className="size-[1em] text-muted-foreground" />
          </Button>
        }
      >
        <HomeList items={all} keyOf={keyOf} renderItem={renderItem}
          read={{ loading: !notes, failed: isError && !notes }}
          empty={<HomeEmptyLine text={t("emptyAction")} />} href="/notes" />
      </HomeCard>
      <NoteSheet sheet={sheet} actions={actions} />
      {actions.deleteDialog}
    </>
  );
}
