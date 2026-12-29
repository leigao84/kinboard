"use client";

import { useShowSaved } from "@/hooks/use-show-saved";
import { BusyIcon } from "@/components/busy-icon";
import { TYPE } from "@/components/type-scale";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { AlertCircle, ChefHat, Download, ExternalLink, Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BOTTOM_SHEET } from "@/components/ui/sheet-placement";
import { useParseRecipeUrl, useRecipes, useSaveParsedRecipe, type ParsedRecipe } from "@/hooks";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useUnitWord } from "@/hooks/use-unit-word";
import { ingredientAmount } from "@/lib/recipe-amount";
import { formatRecipeTime } from "@/lib/recipe-time";
import { findBySource } from "@/lib/recipe-library";
import { importErrorKey } from "@/lib/recipe-import-errors";

/**
 * Import a recipe from a link: one flow for every way in (the library's
 * "Importieren", "Neues Rezept" and the Chefkoch search).
 *
 * The three used to behave differently: the library saved straight away
 * with no preview and stayed put, "Neues Rezept" showed a preview and then
 * fetched the page again to save it, and the Chefkoch search saved and
 * stayed. Here the page is read once, what was read is shown, what was shown
 * is saved, and the saved recipe opens. A recipe already in the collection
 * says so, and a failure says why.
 */

const PREVIEW_INGREDIENTS = 8;

export function RecipeImportPreview({
  url,
  parsed,
  onSaved,
}: {
  url: string;
  parsed: ParsedRecipe;
  onSaved?: () => void;
}) {
  const t = useTranslations("recipes");
  const router = useRouter();
  const locale = useIntlLocale();
  const unitWord = useUnitWord();
  const save = useSaveParsedRecipe();
  const showSaved = useShowSaved();
  const { data: recipes = [] } = useRecipes();
  const existing = findBySource(recipes, parsed.source_url || url);
  const [again, setAgain] = useState(false);
  const title = parsed.title.trim() || t("importSheet.untitled");
  const time = formatRecipeTime(t, parsed.total_time_minutes);

  const handleSave = async () => {
    try {
      const recipe = await save.mutateAsync({ parsed, title });
      showSaved(recipe.id, t("importSheet.saved", { title }));
      onSaved?.();
      router.push(`/recipes/${recipe.id}`);
    } catch {
      toast.error(t("importSheet.saveFailed"));
    }
  };

  return (
    <div className="flex flex-col gap-4" data-testid="recipe-import-preview">
      <div className="flex gap-4">
        <div className="size-24 shrink-0 overflow-hidden rounded-xl bg-muted">
          {parsed.image_url ? (
            <img src={parsed.image_url} alt="" className="size-full object-cover" />
          ) : (
            <div className="flex size-full items-center justify-center">
              <ChefHat className="size-8 text-muted-foreground/30" strokeWidth={1.75} aria-hidden="true" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className={`leading-tight [overflow-wrap:anywhere] ${TYPE.section}`}>{title}</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("importSheet.meta", { ingredients: parsed.ingredients.length, steps: parsed.instructions.length })}
            {time ? ` · ${time}` : ""}
            {parsed.servings ? ` · ${t("servingsCount", { count: parsed.servings })}` : ""}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("importSheet.source", { domain: parsed.source_domain })}</p>
        </div>
      </div>

      {parsed.ingredients.length > 0 && (
        <div>
          <p className="text-kiosk-label mb-2">{t("importSheet.ingredientsHeading")}</p>
          <ul className="grid gap-1 text-sm sm:grid-cols-2">
            {parsed.ingredients.slice(0, PREVIEW_INGREDIENTS).map((ing) => {
              const amount = ingredientAmount(ing, 1, locale, unitWord);
              return (
                <li key={ing.sort_order} className="flex gap-2">
                  <span className="w-20 shrink-0 text-right tabular-nums text-muted-foreground">
                    {amount}
                  </span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{ing.name}</span>
                </li>
              );
            })}
          </ul>
          {parsed.ingredients.length > PREVIEW_INGREDIENTS && (
            <p className="mt-1 text-xs text-muted-foreground">
              {t("importSheet.moreIngredients", { count: parsed.ingredients.length - PREVIEW_INGREDIENTS })}
            </p>
          )}
        </div>
      )}

      {existing && !again ? (
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-muted/40 p-3" role="status">
          <p className="text-sm">{t("importSheet.duplicate", { title: existing.title })}</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button className="flex-1" onClick={() => router.push(`/recipes/${existing.id}`)}>
              {t("importSheet.openExisting")}
            </Button>
            <Button variant="outline" className="flex-1" onClick={() => setAgain(true)}>
              {t("importSheet.saveAnyway")}
            </Button>
          </div>
        </div>
      ) : (
        <Button onClick={handleSave} disabled={save.isPending} className="w-full">
          <BusyIcon busy={save.isPending} icon={Download} className="size-4" />
          {save.isPending ? t("importSheet.saving") : t("importSheet.save")}
        </Button>
      )}
    </div>
  );
}

/** The URL field and what it found: used inline on "Neues Rezept" and inside the sheet. */
export function RecipeImportForm({
  initialUrl = "",
  autoFocus = false,
  onSaved,
}: {
  initialUrl?: string;
  autoFocus?: boolean;
  onSaved?: () => void;
}) {
  const t = useTranslations("recipes");
  const parse = useParseRecipeUrl();
  const [url, setUrl] = useState(initialUrl);
  const [parsed, setParsed] = useState<{ url: string; recipe: ParsedRecipe } | null>(null);
  const { mutateAsync, isPending } = parse;

  const run = async (target = url) => {
    const value = target.trim();
    if (!value || isPending) return;
    setParsed(null);
    try {
      const recipe = await mutateAsync(value);
      setParsed({ url: value, recipe });
    } catch {
      // Shown below from parse.error.
    }
  };

  // A link handed in (the Chefkoch search) is read straight away, once.
  const started = useRef(false);
  useEffect(() => {
    if (!initialUrl || started.current) return;
    started.current = true;
    mutateAsync(initialUrl.trim()).then(
      (recipe) => setParsed({ url: initialUrl.trim(), recipe }),
      () => {},
    );
  }, [initialUrl, mutateAsync]);

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <Label htmlFor="recipe-import-url">{t("importSheet.urlLabel")}</Label>
        <div className="flex gap-2">
          <Input
            id="recipe-import-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            autoFocus={autoFocus}
            placeholder={t("importSheet.placeholder")}
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (parsed) setParsed(null);
              if (parse.isError) parse.reset();
            }}
            className="min-w-0 flex-1"
          />
          <Button type="submit" disabled={!url.trim() || parse.isPending}>
            {parse.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
            {parse.isPending ? t("importSheet.loading") : t("importSheet.detect")}
          </Button>
        </div>
      </form>

      {parse.isError && (
        <div
          role="alert"
          data-testid="recipe-import-error"
          className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
          <div className="flex-1">
            <p>{t(importErrorKey(parse.error))}</p>
            <Button variant="link" className="h-auto p-0" onClick={() => void run()}>
              <RotateCcw className="size-3.5" aria-hidden="true" />
              {t("importSheet.retry")}
            </Button>
          </div>
        </div>
      )}

      {parsed && <RecipeImportPreview url={parsed.url} parsed={parsed.recipe} onSaved={onSaved} />}
    </div>
  );
}

/** The same, in a sheet: a bottom sheet on a phone, docked on a wide screen. */
export function RecipeImportSheet({
  open,
  onOpenChange,
  url,
  heading,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A link to read straight away (the Chefkoch search); none for an empty field. */
  url?: string;
  heading?: string;
}) {
  const t = useTranslations("recipes");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={`sm:max-w-lg max-h-[min(90vh,calc(100dvh-2rem-var(--safety-banner-offset,0px)))] ${BOTTOM_SHEET}`}
       
      >
        <DialogHeader>
          <DialogTitle className="pr-8">{heading ?? t("importSheet.title")}</DialogTitle>
          <DialogDescription>{t("importSheet.description")}</DialogDescription>
        </DialogHeader>
        {/* Keyed by the link, so a second recipe from the search starts fresh. */}
        {open && <RecipeImportForm key={url ?? ""} initialUrl={url} autoFocus={!url} onSaved={() => onOpenChange(false)} />}
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
            {t("importSheet.openOriginal")}
          </a>
        )}
      </DialogContent>
    </Dialog>
  );
}
