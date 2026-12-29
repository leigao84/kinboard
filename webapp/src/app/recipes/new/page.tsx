"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Link as LinkIcon, Plus } from "lucide-react";
import { TYPE } from "@/components/type-scale";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { RecipeImportForm } from "@/components/recipes/recipe-import-sheet";
import { RecipeForm } from "@/components/recipes/recipe-form";
import { emptyRecipeForm, minutes, stepsFromForm, wholeNumber, type RecipeFormValues } from "@/lib/recipe-edit";
import { useCreateRecipe, useKeyboardShortcuts, useSwipeNavigation, type CreateRecipeInput } from "@/hooks";
import { planIngredientSave } from "@/lib/recipe-ingredient-line";
import { useIntlLocale } from "@/hooks/use-intl-locale";

/**
 * A new recipe: a link on top (the common case), writing one yourself
 * below. There used to be a choose screen first, one more tap before every
 * new recipe.
 */
export default function NewRecipePage() {
  useKeyboardShortcuts();
  useSwipeNavigation();
  const router = useRouter();
  const t = useTranslations("recipes");
  const tCommon = useTranslations("common");
  const locale = useIntlLocale();
  const createRecipe = useCreateRecipe();
  const [values, setValues] = useState<RecipeFormValues>(emptyRecipeForm);

  const handleCreate = async () => {
    if (!values.title.trim()) return;
    const prep = minutes(values.prepTime);
    const cook = minutes(values.cookTime);
    // The same reading of a line as the edit page and the importer: "1,5 kg" is 1,5 kg.
    const ingredients = planIngredientSave([], values.ingredients, locale).inserts.map((row) => ({
      ...row,
      sort_order: row.sort_order ?? 0,
    }));
    const input: CreateRecipeInput = {
      title: values.title.trim(),
      description: values.description.trim() || undefined,
      image_url: values.imageUrl || undefined,
      servings: wholeNumber(values.servings),
      prep_time_minutes: prep ?? undefined,
      cook_time_minutes: cook ?? undefined,
      total_time_minutes: prep === null && cook === null ? undefined : (prep ?? 0) + (cook ?? 0),
      difficulty: values.difficulty,
      ingredients,
      instructions: stepsFromForm(values.steps),
      tags: values.tags,
    };
    try {
      const recipe = await createRecipe.mutateAsync(input);
      router.replace(`/recipes/${recipe.id}`);
    } catch {
      toast.error(t("new.saveFailed"));
    }
  };

  return (
    <TooltipProvider>
      <main id="main-content" className="min-h-page relative overflow-hidden">
        <div className="page-gradient" />
        <div className="relative z-10 p-4 md:p-8 max-w-3xl mx-auto safe-area-inset">
          <PageHeader icon={Plus} title={t("new.title")} subtitle={t("new.subtitle")} backHref="/recipes" className="mb-6" />

          <Card className="p-4 sm:p-6">
            <h2 className={`mb-1 flex items-center gap-2 ${TYPE.section}`}>
              <LinkIcon className="size-5 text-primary" aria-hidden="true" />
              {t("new.importHeading")}
            </h2>
            <p className="mb-4 text-sm text-muted-foreground">{t("new.importIntro")}</p>
            <RecipeImportForm />
          </Card>

          <div className="my-6 flex items-center gap-3 text-sm text-muted-foreground" role="separator">
            <span className="h-px flex-1 bg-border" />
            {t("new.orWrite")}
            <span className="h-px flex-1 bg-border" />
          </div>

          <RecipeForm
            values={values}
            onChange={setValues}
            onSubmit={handleCreate}
            submitting={createRecipe.isPending}
            submitLabel={t("new.saveButton")}
            cancel={
              <Button asChild variant="outline">
                <Link href="/recipes">{tCommon("cancel")}</Link>
              </Button>
            }
          />
        </div>
      </main>
    </TooltipProvider>
  );
}
