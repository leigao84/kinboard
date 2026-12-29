"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useHasWasteCalendar, useWasteDayLabel, useWasteLabels, WASTE_PRESENTATION } from "@/components/widgets/waste-collection-widget";
import { useHomeEvents } from "@/hooks/use-home-data";
import { useCalendars, useSetting } from "@/hooks/use-queries";
import { useSaveWasteWords, useWasteWords } from "@/hooks/use-waste-words";
import { personText } from "@/lib/person-color";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import type { WasteTypeId } from "@/lib/waste-types";
import { unknownCollections } from "@/lib/waste-unknown";
import { binOfWasteWord, MAX_WASTE_WORD, MAX_WASTE_WORDS, wasteWord, WASTE_TYPE_IDS, withoutWasteWord, withWasteWord, type WasteWords } from "@/lib/waste-words";

/** How far ahead to look for entries that name no bin: some are collected every four weeks. */
const LOOK_AHEAD_DAYS = 60;

function BinIcon({ id }: { id: WasteTypeId }) {
  const { icon: Icon, color } = WASTE_PRESENTATION[id];
  return <Icon className="size-4 shrink-0" style={{ color: personText(color) }} strokeWidth={1.75} aria-hidden="true" />;
}

/**
 * Settings → Widgets → Waste collection: the family's own words for its bins,
 * and the coming entries that name none the app knows, each with one tap to
 * give its word to a bin (#799). Stays usable with the widget off: the day
 * card, the Integration API and the assistants read the same words.
 */
export function WasteWordsEditor() {
  const t = useTranslations("settings.widgets.wasteWords");
  const labels = useWasteLabels();
  const dayLabel = useWasteDayLabel();
  const words = useWasteWords();
  const { data: stored } = useSetting<unknown>(SETTINGS_KEYS.wasteWords, null);
  const save = useSaveWasteWords();
  const hasWasteCalendar = useHasWasteCalendar();
  const { data: calendars } = useCalendars();
  const { today, zone, data: events } = useHomeEvents({ days: LOOK_AHEAD_DAYS });
  const [draft, setDraft] = useState("");
  const [bin, setBin] = useState<WasteTypeId>("rest");

  // Not before all three are read: an entry would be listed and gone again.
  const ready = stored !== undefined && calendars !== undefined;
  const unknown = useMemo(
    () => (ready && events ? unknownCollections(events, today, zone, hasWasteCalendar, words) : []),
    [ready, events, today, zone, hasWasteCalendar, words],
  );

  const busy = !ready || save.isPending;
  const word = wasteWord(draft);
  const already = word ? binOfWasteWord(words, word) : null;
  const full = (id: WasteTypeId) => (words[id]?.length ?? 0) >= MAX_WASTE_WORDS;

  const store = async (next: WasteWords) => {
    try {
      await save.mutateAsync(next);
      return true;
    } catch {
      toast.error(t("saveFailed"));
      return false;
    }
  };
  const give = async (id: WasteTypeId, missing: string) => {
    if (busy) return;
    if (full(id)) return void toast.error(t("full", { max: MAX_WASTE_WORDS }));
    if (await store(withWasteWord(words, id, missing))) toast.success(t("given", { word: missing, bin: labels[id] }));
  };
  const add = async () => {
    if (busy || !word || already === bin || full(bin)) return;
    const added = draft;
    if (await store(withWasteWord(words, bin, word))) setDraft((now) => (now === added ? "" : now));
  };

  return (
    <div className="mt-3 flex flex-col gap-3 border-t border-border/40 pt-3 text-foreground" data-testid="waste-words">
      <div>
        <p className="text-sm font-medium">{t("label")}</p>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </div>

      {unknown.length > 0 && (
        <section aria-label={t("unknownLabel")} className="rounded-xl border border-border bg-muted/40 p-3" data-testid="waste-unknown">
          <p className="text-sm font-medium">{t("unknownLabel")}</p>
          <p className="text-sm text-muted-foreground">{t("unknownDescription")}</p>
          <ul className="mt-2 flex flex-col divide-y divide-border">
            {unknown.map((entry) => (
              <li key={entry.word} className="flex flex-col gap-2 py-3 last:pb-0">
                <div>
                  <p className="text-sm font-medium">{entry.title}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">{dayLabel(entry.date, entry.daysUntil)}</p>
                </div>
                <div role="group" aria-label={t("giveTo", { word: entry.word })}>
                  <p className="mb-1.5 text-xs text-muted-foreground" aria-hidden="true">{t("giveTo", { word: entry.word })}</p>
                  <div className="flex flex-wrap gap-2">
                    {WASTE_TYPE_IDS.map((id) => (
                      <Button key={id} variant="outline" className="h-11 gap-1.5 rounded-full bg-card px-3 text-sm" disabled={busy} onClick={() => void give(id, entry.word)}>
                        <BinIcon id={id} />
                        {labels[id]}
                      </Button>
                    ))}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {WASTE_TYPE_IDS.some((id) => words[id]?.length) && (
        <ul className="flex flex-wrap gap-2" aria-label={t("label")}>
          {WASTE_TYPE_IDS.flatMap((id) =>
            (words[id] ?? []).map((own) => (
              <li key={own} className="flex min-w-0 items-center gap-1.5 rounded-full border border-border bg-card pl-3 text-sm">
                <BinIcon id={id} />
                <span className="min-w-0"><span className="sr-only">{labels[id]}: </span>{own}</span>
                <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t("remove", { word: own })} disabled={busy} onClick={() => void store(withoutWasteWord(words, own))}>
                  <X className="size-4" />
                </Button>
              </li>
            )),
          )}
        </ul>
      )}

      <div>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <Input value={draft} maxLength={MAX_WASTE_WORD} onChange={(event) => setDraft(event.target.value)} placeholder={t("wordPlaceholder")} aria-label={t("wordLabel")} className="h-11 min-w-0 flex-[1_1_9rem]" />
          <Select value={bin} onValueChange={(id) => setBin(id as WasteTypeId)}>
            <SelectTrigger aria-label={t("binLabel")} className="h-11 w-auto min-w-0 flex-[1_1_9rem]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WASTE_TYPE_IDS.map((id) => (
                <SelectItem key={id} value={id}>
                  <span className="flex items-center gap-2"><BinIcon id={id} />{labels[id]}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="submit" variant="outline" className="h-11" disabled={busy || !word || already === bin || full(bin)}>
            {t("add")}
          </Button>
        </form>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {already === bin && word ? t("already", { word }) : full(bin) ? t("full", { max: MAX_WASTE_WORDS }) : t("hint")}
        </p>
      </div>
    </div>
  );
}
