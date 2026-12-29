import { TYPE } from "@/components/type-scale";
import { useTranslations } from "next-intl";
import { useUnitWord } from "@/hooks/use-unit-word";
import { ingredientAmount } from "@/lib/recipe-amount";
import { groupIngredients } from "@/lib/recipe-ingredient-line";
import type { RecipeIngredient } from "@/types/database";

/**
 * A recipe's ingredients, grouped, with the amounts scaled by `factor` and
 * rounded for the kitchen ("170 g", "¼ EL"). The recipe page and the meal
 * plan's sheet both list them with this, so a planned meal shows what its
 * planned servings need in the same words as the recipe.
 */
export function RecipeIngredientList({
  ingredients,
  factor,
  locale,
  compact = false,
}: {
  ingredients: RecipeIngredient[];
  factor: number;
  locale: string;
  /** Tighter rows, for a sheet. */
  compact?: boolean;
}) {
  const t = useTranslations("recipes");
  const unitWord = useUnitWord();
  const groups = groupIngredients(ingredients);
  if (groups.length === 0) return <p className="text-sm text-muted-foreground">{t("detail.noIngredients")}</p>;
  return (
    <div className="flex flex-col gap-4">
      {groups.map((group, gi) => (
        <div key={gi}>
          {group.group && <h3 className={`mb-1.5 ${TYPE.label}`}>{group.group}</h3>}
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {group.items.map((ing) => (
              <li key={ing.id} className={compact ? "flex gap-3 px-3 py-2 text-sm" : "flex gap-3 px-4 py-2.5"}>
                <span className={`${compact ? "w-20" : "w-24"} shrink-0 text-right font-medium tabular-nums`}>
                  {ingredientAmount(ing, factor, locale, unitWord)}
                </span>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {ing.name}
                  {ing.notes && <span className="text-muted-foreground">, {ing.notes}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
