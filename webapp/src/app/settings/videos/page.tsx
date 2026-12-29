"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ChevronDown, Clapperboard, Plus, RotateCcw, Trash2 } from "lucide-react";
import { SaveButton, useSavedFlash } from "@/components/save-button";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSetting, useUpdateSetting } from "@/hooks/use-queries";
import { useDraft } from "@/hooks/use-draft";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import {
  DEFAULT_VIDEO_SITES,
  DEFAULT_VIDEO_SITE_COLOR,
  newVideoSiteId,
  parseVideoSites,
  type VideoSite,
} from "@/lib/videos";
import { isUnread, SettingsLoadGate } from "@/components/settings/settings-load-gate";

/** The href a typed address parses to, or undefined when it is not http(s). */
function hrefOf(raw: string): string | undefined {
  try {
    const url = new URL(raw.trim());
    if (url.protocol === "http:" || url.protocol === "https:") return url.toString();
  } catch {
    // Not a URL at all.
  }
  return undefined;
}

/**
 * Settings → Videos: the family's streaming services, the whole list in
 * one place. Every service — a built-in or one of the family's own —
 * is edited the same way (its name and its address), deleted, or added,
 * and a reset brings the built-ins back. The list is edited here and
 * saved as one; what is written is the list run through the same parser
 * that reads it (lib/videos.ts), so what is stored is exactly what the
 * Videos page will show.
 */
export default function VideosSettingsPage() {
  const t = useTranslations("settings.videos");
  const [justSaved, flashSaved] = useSavedFlash();
  const query = useSetting(SETTINGS_KEYS.videosServices, null);
  const { data: saved, isPending } = query;
  const update = useUpdateSetting<VideoSite[]>();
  // null until the saved list has been read. Edits stay until saved, whatever
  // a refetch brings meanwhile.
  const sitesDraft = useDraft(saved, (stored): VideoSite[] | null =>
    stored === undefined ? null : parseVideoSites(stored),
  );
  const sites = sitesDraft.value;
  const setSites = sitesDraft.set;
  const [addName, setAddName] = useState("");
  const [addUrl, setAddUrl] = useState("");

  const list = sites ?? [];

  function editSite(id: string, patch: Partial<VideoSite>) {
    setSites((prev) => (prev ?? []).map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }

  function removeSite(id: string) {
    setSites((prev) => (prev ?? []).filter((s) => s.id !== id));
  }

  function addSite() {
    const name = addName.trim();
    const href = hrefOf(addUrl);
    if (name === "" || !href) {
      toast.error(t("invalidService"));
      return;
    }
    setSites((prev) => [
      ...(prev ?? []),
      { id: newVideoSiteId(prev ?? [], name), name, url: href, color: DEFAULT_VIDEO_SITE_COLOR },
    ]);
    setAddName("");
    setAddUrl("");
  }

  function resetSites() {
    setSites(DEFAULT_VIDEO_SITES.map((s) => ({ ...s })));
  }

  async function save() {
    // Every row is checked before anything is written: a name and an
    // http(s) address, as at add time — an edit cannot save a service
    // the parser would drop on the next read.
    for (const site of list) {
      if (site.name.trim() === "" || !hrefOf(site.url)) {
        const field = document.getElementById(
          `videos-site-${site.id}-${site.name.trim() ? "url" : "name"}`,
        );
        const row = field?.closest("details");
        if (row) row.open = true;
        field?.focus();
        toast.error(t("invalidService"));
        return;
      }
    }
    try {
      await update.mutateAsync({
        key: SETTINGS_KEYS.videosServices,
        value: parseVideoSites(list),
      });
      sitesDraft.settle();
      flashSaved();
    } catch {
      toast.error(t("saveFailed"));
    }
  }

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
      <div className="relative z-10 max-w-2xl mx-auto space-y-6">
        <PageHeader title={t("title")} icon={Clapperboard} />

        <p className="text-sm text-muted-foreground">{t("intro")}</p>

        <Card id="services" data-setting="services" className="p-4 sm:p-6 space-y-4">
          <h3 className="font-medium">{t("servicesHeading")}</h3>
          {isUnread(query) ? (
            <SettingsLoadGate queries={[query]} />
          ) : list.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noServices")}</p>
          ) : (
            <div className="space-y-3">
              {list.map((site) => (
                <details key={site.id} className="group rounded-xl border border-border open:bg-muted/20">
                  <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl p-3 hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-primary [&::-webkit-details-marker]:hidden">
                    <span
                      className="flex size-9 shrink-0 items-center justify-center rounded-md text-base font-bold text-white"
                      style={{ backgroundColor: site.color }}
                      aria-hidden="true"
                    >
                      {site.name.charAt(0)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium [overflow-wrap:anywhere]">{site.name || t("nameLabel")}</span>
                      <span className="block truncate text-xs text-muted-foreground">{site.url}</span>
                    </span>
                    <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" />
                  </summary>
                  <div className="grid gap-3 border-t border-border/50 p-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
                    <div>
                      <Label htmlFor={`videos-site-${site.id}-name`}>{t("nameLabel")}</Label>
                      <Input
                        id={`videos-site-${site.id}-name`}
                        value={site.name}
                        onChange={(e) => editSite(site.id, { name: e.target.value })}
                        className="mt-2 h-11"
                      />
                    </div>
                    <div>
                      <Label htmlFor={`videos-site-${site.id}-url`}>{t("urlLabel")}</Label>
                      <Input
                        id={`videos-site-${site.id}-url`}
                        value={site.url}
                        onChange={(e) => editSite(site.id, { url: e.target.value })}
                        inputMode="url"
                        className="mt-2 h-11"
                      />
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-11 justify-self-end text-destructive hover:text-destructive"
                      onClick={() => removeSite(site.id)}
                      aria-label={t("removeService", { name: site.name })}
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </Button>
                  </div>
                </details>
              ))}
            </div>
          )}
          <div className="space-y-3 border-t border-border pt-4">
            <div>
              <Label htmlFor="videos-add-name">{t("nameLabel")}</Label>
              <Input
                id="videos-add-name"
                value={addName}
                onChange={(e) => setAddName(e.target.value)}
                className="mt-2 h-11"
              />
            </div>
            <div>
              <Label htmlFor="videos-add-url">{t("urlLabel")}</Label>
              <Input
                id="videos-add-url"
                value={addUrl}
                onChange={(e) => setAddUrl(e.target.value)}
                placeholder="https://"
                inputMode="url"
                className="mt-2 h-11"
              />
            </div>
            <Button variant="outline" className="min-h-11" onClick={addSite} disabled={sites === null}>
              <Plus className="size-4 mr-2" aria-hidden="true" />
              {t("addButton")}
            </Button>
          </div>
        </Card>

        <div className="flex flex-col-reverse gap-3 sm:flex-row">
          <Button variant="outline" className="min-h-11" onClick={resetSites} disabled={sites === null}>
            <RotateCcw className="size-4 mr-2" aria-hidden="true" />
            {t("resetButton")}
          </Button>
          <SaveButton onClick={save} saving={update.isPending} saved={justSaved} disabled={isPending || sites === null} className="min-h-11 sm:flex-1">
            {t("saveButton")}
          </SaveButton>
        </div>
      </div>
    </main>
  );
}
