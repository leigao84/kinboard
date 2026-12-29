"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/confirm-dialog";
import type { RecipeConflict } from "@/lib/recipe-edit";
import { ingredientToLine } from "@/lib/recipe-ingredient-line";
import { parseInstructions } from "@/lib/recipe-instructions";

const FIELD_LABEL = {
  title: "fieldTitle",
  description: "fieldDescription",
  image_url: "fieldImage",
  servings: "fieldServings",
  prep_time_minutes: "fieldPrepTime",
  cook_time_minutes: "fieldCookTime",
  difficulty: "fieldDifficulty",
  instructions: "sectionInstructions",
} as const;

/**
 * Both changed the same part of a recipe: what it says now, and whose
 * version to keep. Nothing has been written yet; "back" leaves the form as
 * it is.
 */
export function RecipeConflictDialog({
  conflicts,
  pending,
  locale,
  onKeep,
  onBack,
}: {
  conflicts: RecipeConflict[];
  pending: boolean;
  locale: string;
  onKeep: (whose: "mine" | "theirs") => void;
  onBack: () => void;
}) {
  const t = useTranslations("recipes.conflict");
  const tForm = useTranslations("recipes.form");
  const tDifficulty = useTranslations("recipes.difficulty");

  const theirs = (c: RecipeConflict): string => {
    if (c.field === "ingredient") return c.theirs ? ingredientToLine(c.theirs, locale) : t("removed", { name: c.name });
    if (c.field === "instructions") return parseInstructions(c.theirs).map((s, i) => `${i + 1}. ${s.text}`).join("\n") || t("empty");
    if (c.field === "difficulty" && (c.theirs === "einfach" || c.theirs === "mittel" || c.theirs === "schwer")) return tDifficulty(c.theirs);
    return c.theirs === null || c.theirs === "" ? t("empty") : String(c.theirs);
  };

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && !pending && onBack()}
      title={t("title")}
      description={t("description")}
      body={
        <div className="flex flex-col gap-3 text-sm">
          <dl className="flex max-h-[40dvh] flex-col gap-3 overflow-y-auto rounded-lg border border-border p-3" data-testid="recipe-conflicts">
            {conflicts.map((c, i) => (
              <div key={i}>
                <dt className="text-muted-foreground">{tForm(c.field === "ingredient" ? "placeholderIngredient" : FIELD_LABEL[c.field])}</dt>
                <dd className="whitespace-pre-line [overflow-wrap:anywhere]">
                  {c.field === "image_url" && c.theirs ? <img src={String(c.theirs)} alt="" className="mt-1 h-20 rounded-md object-cover" /> : theirs(c)}
                </dd>
              </div>
            ))}
          </dl>
          <p className="text-muted-foreground">{t("rest")}</p>
          <Button variant="outline" disabled={pending} onClick={() => onKeep("theirs")}>
            {t("theirs")}
          </Button>
        </div>
      }
      confirmLabel={t("mine")}
      cancelLabel={t("back")}
      pending={pending}
      keepOpenOnConfirm
      onConfirm={() => onKeep("mine")}
    />
  );
}
