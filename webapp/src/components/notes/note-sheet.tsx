"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Loader2, PenLine, Trash2, Type } from "lucide-react";
import { useShowSaved } from "@/hooks/use-show-saved";
import { useCreateNote, usePeople, useUpdateNote } from "@/hooks";
import { useSetting } from "@/hooks/use-queries";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { notePaperColor, parseNoteDress, pinnedWallNote } from "@/lib/note";
import {
  EMPTY_NOTE_SHEET,
  noteEditChange,
  noteSheetChanges,
  noteSheetDirty,
  noteSheetPayload,
  noteSnippet,
  sheetFieldsOf,
  wallNotice,
  type BoardNote,
  type NoteChange,
  type NoteSheetFields,
} from "@/lib/note-board";
import { NoteEditor } from "@/components/note-editor";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { BOTTOM_SHEET, SHEET_HEADING, SHEET_ACTIONS } from "@/components/ui/sheet-placement";
import { ConfirmDialog } from "@/components/confirm-dialog";
import type { NoteActions } from "./use-note-actions";

const NOBODY = "none";

/**
 * The note sheet's state: new or which note, its fields as opened and as
 * they are now. The page's header button, the phone's add button, a tap on
 * a card and both Home widgets open the same sheet.
 */
export function useNoteSheet() {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<BoardNote | null>(null);
  const [initial, setInitial] = useState<NoteSheetFields>(EMPTY_NOTE_SHEET);
  const [fields, setFields] = useState<NoteSheetFields>(EMPTY_NOTE_SHEET);

  const openNew = (mode: NoteSheetFields["mode"] = "typed") => {
    const start = { ...EMPTY_NOTE_SHEET, mode };
    setEditing(null);
    setInitial(start);
    setFields(start);
    setOpen(true);
  };
  const openEdit = (note: BoardNote) => {
    const start = sheetFieldsOf(note);
    setEditing(note);
    setInitial(start);
    setFields(start);
    setOpen(true);
  };
  return { open, setOpen, editing, initial, fields, setFields, openNew, openEdit };
}

export type NoteSheetState = ReturnType<typeof useNoteSheet>;

/**
 * New note and edit note, one sheet, placed like the other pages' sheets
 * (ui/sheet-placement.ts): a bottom sheet on a phone, a centred dialog
 * everywhere else (owner, 2026-12-10: no panel docked to the right edge).
 * A drawing wants room, so a drawn note's dialog is wider.
 *
 * Up front the note itself -- written or drawn -- then who it is from
 * (drawings too), "An die Wand heften" with what that means, and Delete
 * when editing. Save and Abbrechen stay in a footer stuck to the bottom,
 * so Speichern is on screen on a phone however long the note is. Closing
 * with something unsaved asks first, whichever way it is closed.
 */
export function NoteSheet({ sheet, actions }: { sheet: NoteSheetState; actions: NoteActions }) {
  const t = useTranslations("notes");
  const tCommon = useTranslations("common");
  const showSaved = useShowSaved();
  const id = useId();
  const { data: people } = usePeople();
  const { data: savedDress } = useSetting<unknown>(SETTINGS_KEYS.familyNote, null);
  const paperColor = notePaperColor(parseNoteDress(savedDress));
  const createNote = useCreateNote();
  const updateNote = useUpdateNote();
  // What to do once the user agrees to throw away what is in the sheet:
  // close it, or switch a new note between writing and drawing.
  const [discardThen, setDiscardThen] = useState<null | (() => void)>(null);

  const { fields: f, setFields, editing } = sheet;
  const set = <K extends keyof NoteSheetFields>(key: K, value: NoteSheetFields[K]) =>
    setFields((prev) => ({ ...prev, [key]: value }));
  const payload = noteSheetPayload(f);
  const pending = createNote.isPending || updateNote.isPending;
  const drawn = f.mode === "drawn";

  // Which note the wall shows now, for the pin's hint: a pinned note that
  // is not the wall's moves there on Save (any write makes it the newest).
  const wallNote = pinnedWallNote(actions.notes);
  const otherOnWall = f.pinned && wallNote && wallNote.id !== editing?.id ? wallNote : null;

  const close = () => {
    setDiscardThen(null);
    sheet.setOpen(false);
  };
  const requestClose = () => {
    if (noteSheetDirty(sheet.initial, f)) setDiscardThen(() => close);
    else close();
  };
  // A new note is written or drawn, not both: switching away from words or
  // ink asks first, and then leaves nothing of the other behind to be
  // dropped silently on Save.
  const switchMode = (mode: NoteSheetFields["mode"]) => {
    if (mode === f.mode) return;
    const next = () => setFields((prev) => ({ ...prev, mode, text: "", strokes: [] }));
    const holds = f.mode === "typed" ? f.text.trim().length > 0 : f.strokes.length > 0;
    if (holds) setDiscardThen(() => () => {
      next();
      setDiscardThen(null);
    });
    else next();
  };

  // The note lights up in its place; a change of the wall is said in words as well.
  const said = (noteId: string, notice: ReturnType<typeof wallNotice>, plain: string, nowOnWall: string) => {
    if (notice) toast.success(actions.wallMessage(notice, plain, nowOnWall));
    showSaved(noteId, notice ? null : plain);
  };

  const save = async () => {
    if (!payload || pending) return;
    try {
      if (editing) {
        // Only what was changed here is written: a sheet left open while
        // another screen took the note off the wall or changed its author
        // must not put those back.
        const changes = noteSheetChanges(sheet.initial, f);
        if (!changes) {
          close();
          return;
        }
        const notice = wallNotice(actions.notes, noteEditChange(editing.id, changes));
        await updateNote.mutateAsync({ id: editing.id, ...changes });
        said(editing.id, notice, t("toastUpdated"), t("toastSavedOnWall"));
      } else {
        const change: NoteChange = { id: "__new__", kind: "create", note: { id: "__new__", ...payload } };
        const notice = wallNotice(actions.notes, change);
        const { id: created } = await createNote.mutateAsync(payload);
        said(created, notice, t("toastCreated"), t("toastCreatedOnWall"));
      }
      close();
    } catch {
      // The sheet stays open with everything in it: nothing typed is lost.
      toast.error(editing ? t("toastUpdateFailed") : t("toastCreateFailed"));
    }
  };

  const ids = { text: `${id}-text`, author: `${id}-author`, pin: `${id}-pin`, pinHint: `${id}-pin-hint` };

  return (
    <>
      <Dialog open={sheet.open} onOpenChange={(open) => (open ? sheet.setOpen(true) : requestClose())}>
        <DialogContent
          data-testid="note-sheet"
          className={`p-0 gap-0 ${BOTTOM_SHEET} ${drawn ? "sm:max-w-3xl" : "sm:max-w-lg"}`}
          // Editing, focus the sheet, not the text: on a phone or the wall a
          // focused field throws the keyboard over the note the moment it is
          // tapped. A new written note focuses its text (autoFocus below).
          onOpenAutoFocus={(event) => {
            if (!editing && !drawn) return;
            event.preventDefault();
            (event.currentTarget as HTMLElement | null)?.focus();
          }}
        >
          <DialogHeader className={SHEET_HEADING}>
            <DialogTitle>{editing ? t("sheetEditTitle") : t("sheetNewTitle")}</DialogTitle>
          </DialogHeader>

          <div className="flex flex-col gap-5 px-4 pb-4 pt-2 sm:px-6">
            {!editing && (
              <SegmentedControl
                value={f.mode}
                onValueChange={(v) => switchMode(v as NoteSheetFields["mode"])}
                aria-label={t("modeLabel")}
                className="h-auto max-w-full flex-wrap self-start"
              >
                <SegmentedControlItem value="typed" className="min-h-11 gap-2 px-2 sm:px-4">
                  <Type className="size-4" aria-hidden="true" />
                  {t("modeWrite")}
                </SegmentedControlItem>
                <SegmentedControlItem value="drawn" className="min-h-11 gap-2 px-2 sm:px-4">
                  <PenLine className="size-4" aria-hidden="true" />
                  {t("modeDraw")}
                </SegmentedControlItem>
              </SegmentedControl>
            )}

            {drawn ? (
              <NoteEditor strokes={f.strokes} onStrokesChange={(next) => set("strokes", next)} paperColor={paperColor} />
            ) : (
              <div className="flex flex-col gap-2">
                <Label htmlFor={ids.text}>{t("fieldText")}</Label>
                <Textarea
                  id={ids.text}
                  value={f.text}
                  onChange={(e) => set("text", e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      void save();
                    }
                  }}
                  placeholder={t("writePlaceholder")}
                  autoFocus={!editing}
                  rows={6}
                  className="min-h-[9rem] text-base [overflow-wrap:anywhere]"
                />
                <p className="hidden text-xs text-muted-foreground can-hover:block">{t("saveHint")}</p>
              </div>
            )}

            {people && people.length > 0 && (
              <div className="flex flex-col gap-2">
                <Label htmlFor={ids.author}>{t("authorLabel")}</Label>
                <Select value={f.personId ?? NOBODY} onValueChange={(v) => set("personId", v === NOBODY ? null : v)}>
                  <SelectTrigger id={ids.author} className="min-h-11 sm:max-w-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NOBODY}>
                      <span className="text-muted-foreground">{t("authorNone")}</span>
                    </SelectItem>
                    {people.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        <span className="flex items-center gap-2">
                          <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: p.color }} aria-hidden="true" />
                          {p.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="flex items-start justify-between gap-4 rounded-xl border border-border p-4">
              <div className="flex flex-col gap-1">
                <Label htmlFor={ids.pin} className="text-base">{t("pinLabel")}</Label>
                <p id={ids.pinHint} className="text-sm text-muted-foreground">
                  {otherOnWall
                    ? noteSnippet(otherOnWall) === null
                      ? t("pinHintMovesDrawn")
                      : t("pinHintMoves", { snippet: noteSnippet(otherOnWall)! })
                    : t("pinHint")}
                </p>
              </div>
              <Switch
                id={ids.pin}
                checked={f.pinned}
                onCheckedChange={(v) => set("pinned", v)}
                aria-describedby={ids.pinHint}
                className="hit-44 mt-1 shrink-0"
              />
            </div>

          </div>

          <div className={`sticky bottom-0 ${SHEET_ACTIONS}`}>
            {/* Delete lives here, not on the card, and in the footer so a tall
                drawing never pushes it out of reach. It asks first and then
                offers an undo; the question opens over the sheet, and the
                sheet closes only once the note is gone, so Abbrechen keeps
                every edit. On a phone, where the row is narrow, it is the bin alone, beside Abbrechen. */}
            {editing && (
              <Button
                variant="ghost"
                className="hit-44 mr-auto min-h-11 min-w-11 gap-2 px-2 text-destructive hover:text-destructive"
                aria-label={t("deleteAria")}
                onClick={() => actions.askDelete(editing, close)}
              >
                <Trash2 className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">{t("deleteAria")}</span>
              </Button>
            )}
            <Button variant="outline" className="hit-44 min-h-11" onClick={requestClose}>
              {tCommon("cancel")}
            </Button>
            <Button className="hit-44 min-h-11" data-testid="note-sheet-save" onClick={() => void save()} disabled={!payload || pending}>
              {pending && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />}
              {tCommon("save")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={discardThen !== null}
        onOpenChange={(open) => {
          if (!open) setDiscardThen(null);
        }}
        title={t("discardTitle")}
        description={t("discardDescription")}
        confirmLabel={t("discardConfirm")}
        cancelLabel={t("discardCancel")}
        destructive
        onConfirm={() => discardThen?.()}
      />
    </>
  );
}
