"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Check, ChevronRight, StickyNote } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { fetchSetting, useSetting, useUpdateSetting } from "@/hooks/use-queries";
import { useFamilyStore } from "@/stores/family-store";
import { useDraft } from "@/hooks/use-draft";
import { createClient } from "@/lib/db/client";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import {
  DEFAULT_NOTE_PAPER_ID,
  NOTE_PAPERS,
  NOTE_STYLES,
  notePaperColor,
  noteStyle,
  parseNoteDress,
  type NotePaperId,
  type NoteStyle,
} from "@/lib/note";
import { ANNOUNCE_FAILURE } from "@/lib/app-query-client";
import { SettingsLoadGate } from "@/components/settings/settings-load-gate";
import { toast } from "sonner";

/**
 * Settings → Notes: how the family's drawn notes are dressed — a
 * sticky note or a plain sheet, and the paper they are written on —
 * plus a pointer at the notes themselves, which live on the Notes
 * page. The dress is a family choice, not a property of one note, so
 * it stayed in the family's settings (the family_note row) when the
 * notes unified; every surface — the editor included — reads the same
 * choice. A pick is saved the moment it is made, merged onto the
 * stored value fetched fresh, so nothing else the row carries is ever
 * overwritten from a stale snapshot.
 */
export default function NotesSettingsPage() {
  const t = useTranslations("settings.notes");
  const tCommon = useTranslations("common");
  const { family } = useFamilyStore();
  const query = useSetting<unknown>(SETTINGS_KEYS.familyNote, null);
  const { data: saved } = query;
  const updateSetting = useUpdateSetting<Record<string, unknown>>({ meta: ANNOUNCE_FAILURE });

  // null until the saved dress has been read: the pickers are not shown
  // with the defaults for a moment and then corrected. A pick shows at once
  // and stays while it is saved, whatever a refetch brings meanwhile.
  const dressDraft = useDraft(saved, (stored): { style: NoteStyle; paper: NotePaperId } | null => {
    if (stored === undefined) return null;
    const dress = parseNoteDress(stored);
    return {
      style: noteStyle(dress),
      paper: NOTE_PAPERS.some((p) => p.id === dress.paper)
        ? (dress.paper as NotePaperId)
        : DEFAULT_NOTE_PAPER_ID,
    };
  });
  const style = dressDraft.value?.style ?? null;
  const paper = dressDraft.value?.paper ?? null;

  const choose = async (nextStyle: NoteStyle, nextPaper: NotePaperId) => {
    dressDraft.set({ style: nextStyle, paper: nextPaper });
    if (!family?.id) return;
    const db = createClient();
    let stored: Record<string, unknown> | null;
    try {
      stored = await fetchSetting<Record<string, unknown> | null>(
        db,
        family.id,
        SETTINGS_KEYS.familyNote,
        null,
      );
    } catch {
      dressDraft.reset();
      toast.error(tCommon("saveFailedToast"), { id: "save-failed" });
      return;
    }
    updateSetting.mutate(
      {
        key: SETTINGS_KEYS.familyNote,
        ownRead: true,
        value: { ...(stored ?? {}), style: nextStyle, paper: nextPaper },
      },
      { onSuccess: () => dressDraft.settle(), onError: () => dressDraft.reset() },
    );
  };

  const paperColor =
    NOTE_PAPERS.find((p) => p.id === paper)?.color ?? notePaperColor(parseNoteDress(saved));
  const paperName = paper ?? DEFAULT_NOTE_PAPER_ID;

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
      <div className="relative z-10 max-w-2xl mx-auto space-y-6">
        <PageHeader title={t("title")} icon={StickyNote} />

        <p className="text-sm text-muted-foreground">{t("intro")}</p>

        <SettingsLoadGate queries={[query]}>
          <Card className="p-4 sm:p-6 space-y-5">
            <div id="style" data-setting="style" className="space-y-2">
              <h2 className="text-sm font-medium">{t("styleTitle")}</h2>
              <div className="grid grid-cols-2 gap-3" role="group" aria-label={t("styleTitle")}>
                {NOTE_STYLES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={style === s}
                    onClick={() => paper !== null && void choose(s, paper)}
                    className={`flex min-w-0 flex-col items-center justify-center gap-3 rounded-xl border px-2 py-4 text-sm font-medium [overflow-wrap:anywhere] transition-colors ${
                      style === s
                        ? "border-primary bg-primary/5 text-primary ring-1 ring-primary"
                        : "border-border hover:bg-accent/50"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-14 w-16 shrink-0 flex-col justify-center gap-1.5 rounded-md border border-black/10 px-3 ${
                        s === "sticky" ? "-rotate-6 elev-sm" : ""
                      }`}
                      style={{ backgroundColor: paperColor }}
                    >
                      <span className="h-0.5 rounded-full bg-black/30" />
                      <span className="h-0.5 rounded-full bg-black/20" />
                      <span className="h-0.5 w-2/3 rounded-full bg-black/20" />
                    </span>
                    {t(s === "sticky" ? "styleSticky" : "stylePlain")}
                  </button>
                ))}
              </div>
            </div>

            <div id="paper" data-setting="paper" className="space-y-2">
              <h2 className="text-sm font-medium">{t("paperTitle")}</h2>
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("paperTitle")}>
                {NOTE_PAPERS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-label={t(`paper.${p.id}`)}
                    aria-pressed={paper === p.id}
                    onClick={() => style !== null && void choose(style, p.id)}
                    className={`grid size-11 place-items-center rounded-full border-2 text-zinc-900 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${
                      paper === p.id ? "border-foreground" : "border-black/20"
                    }`}
                    style={{ backgroundColor: p.color }}
                  >
                    {paper === p.id && <Check className="size-5" aria-hidden="true" />}
                  </button>
                ))}
                <span className="w-full text-sm text-muted-foreground sm:ml-2 sm:w-auto">{t(`paper.${paperName}`)}</span>
              </div>
            </div>
          </Card>
        </SettingsLoadGate>

        <Card className="p-2">
          <Link
            href="/notes"
            className="flex items-center gap-3 rounded-xl px-3 py-3 transition-colors hover:bg-accent/50"
          >
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{t("openNotes")}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </Link>
        </Card>
      </div>
    </main>
  );
}
