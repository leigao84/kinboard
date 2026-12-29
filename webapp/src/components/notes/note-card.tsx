"use client";

import type { CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { Pin } from "lucide-react";
import { NoteView } from "@/components/note-canvas";
import { drawnStrokesOf, isDrawnNote } from "@/lib/note";
import { hslCss, noteCardTone, type BoardNote } from "@/lib/note-board";
import { formatDay } from "@/lib/format-day";
import { useIntlLocale } from "@/hooks/use-intl-locale";

/**
 * One note on the board: the whole card is the button that opens its sheet,
 * so there are no small edit, pin and delete buttons waiting for a hover.
 *
 * A typed note is a sheet of pale paper in its colour in the light theme;
 * in the dark theme it stays the theme's card and the colour is the edge
 * along its top (noteCardTone). A drawn note stands on the theme's card
 * with its drawing on the family's paper inside, so the name and date under
 * it are never grey on yellow. Long words and links wrap inside the card,
 * and a very long note is cut after a dozen lines: the sheet has the rest.
 *
 * A drawn note spans the whole row of the grid (owner, 2026-12-09): the row
 * before it ends short where its date puts it, so the board still reads
 * newest first. Its drawing keeps its shape, at most about half a screen tall.
 *
 * The pinned mark is a label, not a second pin: "An der Wand" on the one
 * note Home and the screensaver show, "Angeheftet" on the other pinned ones.
 */
export function NoteCard({
  note,
  author,
  paperColor,
  onWall,
  onOpen,
}: {
  note: BoardNote;
  author: { name: string; color: string } | undefined;
  paperColor: string;
  onWall: boolean;
  onOpen: () => void;
}) {
  const t = useTranslations("notes");
  const intlLocale = useIntlLocale();
  const drawn = isDrawnNote(note);
  const tone = noteCardTone(note.id);
  const style = {
    "--note-paper": drawn ? "hsl(var(--card))" : hslCss(tone.paperLight),
    "--note-edge": drawn ? paperColor : hslCss(tone.edgeLight),
    "--note-edge-dark": drawn ? paperColor : hslCss(tone.edgeDark),
  } as CSSProperties;

  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="note-card"
      data-note-id={note.id}
      data-entry={note.id}
      data-on-wall={onWall || undefined}
      data-pinned={note.pinned || undefined}
      style={style}
      className={`group relative flex w-full min-w-0 flex-col gap-3 rounded-2xl border border-border/60 border-t-4 [border-top-color:var(--note-edge)] bg-[var(--note-paper)] p-5 text-left text-foreground elev-sm transition-shadow hover:elev-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 dark:bg-card dark:[border-top-color:var(--note-edge-dark)] ${
        note.pinned ? "elev-md" : ""
      } ${drawn ? "col-span-full" : ""}`}
    >
      {note.pinned && (
        <span
          data-testid={onWall ? "note-on-wall" : "note-pinned"}
          className={`inline-flex items-center gap-1.5 self-start rounded-full px-2.5 py-1 text-xs font-semibold ${
            onWall ? "bg-primary text-primary-foreground" : "border border-foreground/25 bg-background/60 text-foreground/80"
          }`}
        >
          <Pin className="size-3.5 fill-current" aria-hidden="true" />
          {onWall ? t("onWall") : t("pinnedBadge")}
        </span>
      )}

      {drawn ? (
        <>
          <NoteView
            strokes={drawnStrokesOf(note)}
            paperColor={paperColor}
            className="mx-auto block h-auto max-h-[50vh] w-auto max-w-full rounded-lg"
          />
          <span className="sr-only">{t("drawnNote")}</span>
        </>
      ) : (
        <span data-note-text className="line-clamp-[12] whitespace-pre-line text-base leading-relaxed [overflow-wrap:anywhere]">
          {note.content}
        </span>
      )}

      <span className="mt-auto flex min-w-0 flex-wrap items-center gap-2 border-t border-current/10 pt-3 text-xs text-muted-foreground">
        {author && (
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: author.color }} aria-hidden="true" />
            <span className="truncate">{author.name}</span>
          </span>
        )}
        {author && note.created_at && <span aria-hidden="true">·</span>}
        {note.created_at && (
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatDay(new Date(note.created_at), intlLocale, "dayMonthYear")}
          </span>
        )}
      </span>
    </button>
  );
}
