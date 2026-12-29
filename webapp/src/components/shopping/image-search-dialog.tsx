"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AlertCircle, Image as ImageIcon, Search } from "lucide-react";
import { BusyIcon } from "@/components/busy-icon";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";

interface ImageResult {
  url: string;
  thumbnail: string;
  title: string;
}

type Search =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "done"; results: ImageResult[] }
  | { state: "failed" };

/**
 * Pick a picture for a shopping item from a web image search.
 *
 * A failed search used to look exactly like an empty one ("Keine Bilder
 * gefunden"): a 500 from /api/images/search was dropped on the floor. It now
 * says the search did not work, with a way to try again.
 */
export function ImageSearchDialog({
  itemName,
  familyId,
  onPick,
  onClose,
}: {
  /** The item to find a picture for; null closes the dialog. */
  itemName: string | null;
  familyId: string | null | undefined;
  onPick: (url: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations("shopping");
  const locale = useLocale();
  const [query, setQuery] = useState(itemName ?? "");
  const [search, setSearch] = useState<Search>({ state: "idle" });

  const run = async (q: string) => {
    if (q.trim().length < 2) return;
    setSearch({ state: "loading" });
    try {
      // family_id is optional — it only unlocks the Unsplash provider
      // for households that already configured a key for the screensaver.
      const params = new URLSearchParams({ q, limit: "12", locale });
      if (familyId) params.set("family_id", familyId);
      const response = await fetch(`/api/images/search?${params.toString()}`);
      if (!response.ok) throw new Error(`image search ${response.status}`);
      const data = await response.json();
      setSearch({ state: "done", results: Array.isArray(data.results) ? data.results : [] });
    } catch (err) {
      console.error("Image search failed:", err);
      setSearch({ state: "failed" });
    }
  };

  // The first search runs as the dialog opens, for the item's own name.
  useEffect(() => {
    if (!itemName) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetches the first results as the dialog opens; they are set when the answer arrives
    void run(itemName);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening; `run` is recreated every render
  }, [itemName]);

  return (
    <Dialog open={itemName !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl max-h-[min(80vh,calc(100dvh-2rem-var(--safety-banner-offset,0px)))] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Search className="size-5" aria-hidden="true" />
            {t("imageDialogTitle", { name: itemName ?? "" })}
          </DialogTitle>
        </DialogHeader>

        <div className="mb-4 flex gap-2">
          <Input
            placeholder={t("imageSearchInputPlaceholder")}
            aria-label={t("imageSearchInputPlaceholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void run(query);
            }}
            className="flex-1"
          />
          <Button
            aria-label={t("imageSearchTooltip")}
            onClick={() => void run(query)}
            disabled={search.state === "loading" || query.trim().length < 2}
            className="size-11 sm:size-10"
          >
            <BusyIcon busy={search.state === "loading"} icon={Search} className="size-4" />
          </Button>
        </div>

        <ScrollArea className="-mx-6 flex-1 px-6">
          {search.state === "loading" ? (
            <div className="grid grid-cols-3 gap-3 md:grid-cols-4">
              {Array.from({ length: 8 }, (_, i) => (
                <Skeleton key={i} className="aspect-square rounded-lg" />
              ))}
            </div>
          ) : search.state === "failed" ? (
            <div role="alert" className="flex flex-col items-center justify-center gap-2 py-12 text-center" data-testid="image-search-failed">
              <AlertCircle className="size-10 text-destructive/70" aria-hidden="true" />
              <p className="font-medium">{t("imageSearchFailedTitle")}</p>
              <p className="text-sm text-muted-foreground">{t("imageSearchFailedDescription")}</p>
              <Button variant="outline" className="mt-2" onClick={() => void run(query)}>
                {t("errorRetry")}
              </Button>
            </div>
          ) : search.state === "done" && search.results.length > 0 ? (
            <div className="grid grid-cols-3 gap-3 md:grid-cols-4">
              {search.results.map((result, index) => (
                <button
                  key={index}
                  type="button"
                  onClick={() => onPick(result.thumbnail || result.url)}
                  aria-label={result.title || t("imageSearchTooltip")}
                  className="relative aspect-square overflow-hidden rounded-lg border-2 border-transparent bg-muted/20 transition-colors hover:border-primary focus:border-primary focus:outline-none"
                >
                  <img
                    src={result.thumbnail || result.url}
                    alt=""
                    className="absolute inset-0 size-full object-cover object-center"
                    onError={(e) => {
                      (e.target as HTMLImageElement).style.display = "none";
                    }}
                  />
                </button>
              ))}
            </div>
          ) : search.state === "done" ? (
            <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
              <ImageIcon className="mb-3 size-12 opacity-30" aria-hidden="true" />
              <p>{t("imageNoResultsTitle")}</p>
              <p className="mt-1 text-sm">{t("imageNoResultsDescription")}</p>
            </div>
          ) : null}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
