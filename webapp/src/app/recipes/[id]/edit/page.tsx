"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ChefHat, ArrowLeft } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TooltipProvider } from "@/components/ui/tooltip";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { useRecipe, useUpdateRecipe, useKeyboardShortcuts, useSwipeNavigation, type UpdateRecipeInput } from "@/hooks";
import type { RecipeWithIngredients } from "@/types/database";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formFromRecipe, recipeChanges, type RecipeConflict, type RecipeFormValues } from "@/lib/recipe-edit";
import { RecipeConflictDialog } from "@/components/recipes/recipe-conflict-dialog";
import { RecipeForm } from "@/components/recipes/recipe-form";

export default function EditRecipePage() {
  useKeyboardShortcuts();
  useSwipeNavigation();
  const t = useTranslations("recipes");
  const tCommon = useTranslations("common");
  const params = useParams();
  const router = useRouter();
  const recipeId = params.id as string;
  const locale = useIntlLocale();

  const { data: recipe, isLoading, error } = useRecipe(recipeId);
  const updateRecipe = useUpdateRecipe();

  // Filled once per recipe, during render: a refetch (a window focus) leaves
  // what is being typed alone, and another recipe's edit page fills the form
  // with that one. The recipe it was filled from is kept with it: a save
  // writes the difference to that one, not to a newer one the form never
  // showed.
  const [loaded, setLoaded] = useState<{ recipe: RecipeWithIngredients; values: RecipeFormValues } | null>(null);
  const [conflict, setConflict] = useState<{ conflicts: RecipeConflict[]; current: RecipeWithIngredients } | null>(null);
  const [values, setValues] = useState<RecipeFormValues | null>(null);
  if (recipe && recipe.id !== loaded?.recipe.id) {
    const initial = formFromRecipe(recipe, locale);
    setLoaded({ recipe, values: initial });
    setValues(initial);
  }

  const handleSave = async (answer?: UpdateRecipeInput["answer"]) => {
    if (!values || !loaded || !values.title.trim()) return;
    const base = loaded.recipe;
    const changes = recipeChanges(base, loaded.values, values, locale);
    if (Object.keys(changes).length === 0) {
      router.push(`/recipes/${recipeId}`);
      return;
    }
    try {
      const result = await updateRecipe.mutateAsync({ base, changes, answer });
      if (result.status === "conflict") {
        setConflict(result);
        return;
      }
      setConflict(null);
      toast.success(t(result.merged ? "edit.savedMerged" : "edit.saved"));
      router.push(`/recipes/${recipeId}`);
    } catch {
      toast.error(t("edit.updateFailed"));
    }
  };

  if (isLoading) {
    return (
      <TooltipProvider>
        <main id="main-content" className="min-h-page relative overflow-hidden">
          <div className="page-gradient" />
          <div className="relative z-10 p-4 md:p-8 max-w-3xl mx-auto safe-area-inset">
            <Skeleton className="h-10 w-48 mb-6" />
            <Card className="p-6">
              <Skeleton className="h-6 w-32 mb-4" />
              <div className="flex flex-col gap-4">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-20 w-full" />
              </div>
            </Card>
          </div>
        </main>
      </TooltipProvider>
    );
  }

  if (error || !recipe || !values) {
    return (
      <TooltipProvider>
        <main id="main-content" className="min-h-page relative overflow-hidden">
          <div className="page-gradient" />
          <div className="relative z-10 p-4 md:p-8 max-w-3xl mx-auto safe-area-inset">
            <Card className="p-8 text-center">
              <ChefHat className="size-12 mx-auto mb-3 text-destructive opacity-50" />
              <p className="text-destructive font-medium">{t("detail.notFoundTitle")}</p>
              <p className="text-sm text-muted-foreground mt-1 mb-4">{t("detail.notFoundDescription")}</p>
              <Button asChild variant="outline">
                <Link href="/recipes">
                  <ArrowLeft className="size-4" />
                  {t("detail.backToRecipes")}
                </Link>
              </Button>
            </Card>
          </div>
        </main>
      </TooltipProvider>
    );
  }

  return (
    <TooltipProvider>
      <main id="main-content" className="min-h-page relative overflow-hidden">
        <div className="page-gradient" />
        <div className="relative z-10 p-4 md:p-8 max-w-3xl mx-auto safe-area-inset">
          <PageHeader
            icon={ChefHat}
            title={t("edit.title")}
            subtitle={recipe.title}
            backHref={`/recipes/${recipeId}`}
            backLabel={recipe.title}
            className="mb-6"
          />
          <RecipeForm
            values={values}
            onChange={setValues}
            onSubmit={() => void handleSave()}
            submitting={updateRecipe.isPending}
            submitLabel={tCommon("save")}
            cancel={
              <Button asChild variant="outline">
                <Link href={`/recipes/${recipeId}`}>{tCommon("cancel")}</Link>
              </Button>
            }
          />
          {conflict && (
            <RecipeConflictDialog
              conflicts={conflict.conflicts}
              pending={updateRecipe.isPending}
              locale={locale}
              onKeep={(keep) => void handleSave({ seen: conflict.current, keep })}
              onBack={() => setConflict(null)}
            />
          )}
        </div>
      </main>
    </TooltipProvider>
  );
}
