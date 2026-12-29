"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ImageIcon, Plus, Save, Trash2 } from "lucide-react";
import { BusyIcon } from "@/components/busy-icon";
import { TYPE } from "@/components/type-scale";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RecipeImagePicker } from "@/components/recipe-image-picker";
import { RecipeTagInput } from "@/components/recipe-tag-input";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useUnitWord } from "@/hooks/use-unit-word";
import { formatAmount } from "@/lib/recipe-amount";
import { lineToIngredient } from "@/lib/recipe-ingredient-line";
import { newKey, type Difficulty, type RecipeFormValues } from "@/lib/recipe-edit";

export {
  emptyRecipeForm,
  newKey,
  stepsFromForm,
  wholeNumber,
  type Difficulty,
  type RecipeFormValues,
} from "@/lib/recipe-edit";

const NONE = "none";

/** The parsed preview under an ingredient line: what will be saved. */
function LinePreview({ line }: { line: string }) {
  const t = useTranslations("recipes.form");
  const locale = useIntlLocale();
  const unitWord = useUnitWord();
  if (!line.trim()) return null;
  const parsed = lineToIngredient(line);
  const amount = formatAmount(parsed.quantity, parsed.unit, locale);
  return (
    <p className="mt-1 flex flex-wrap gap-1.5 [overflow-wrap:anywhere] pl-1 text-xs text-muted-foreground" data-testid="ingredient-preview">
      <span className="rounded bg-muted px-1.5 py-0.5">
        {t("placeholderQuantity")}: {amount || t("previewNone")}
      </span>
      {parsed.unit && (
        <span className="rounded bg-muted px-1.5 py-0.5">
          {t("placeholderUnit")}: {unitWord(parsed.unit, parsed.quantity ?? 1)}
        </span>
      )}
      <span className="rounded bg-muted px-1.5 py-0.5">
        {t("placeholderIngredient")}: <span className="text-foreground">{parsed.name}</span>
      </span>
      {parsed.notes && (
        <span className="rounded bg-muted px-1.5 py-0.5">
          {t("placeholderNote")}: {parsed.notes}
        </span>
      )}
    </p>
  );
}

export function RecipeForm({
  values,
  onChange,
  onSubmit,
  submitting,
  submitLabel,
  cancel,
}: {
  values: RecipeFormValues;
  onChange: (next: RecipeFormValues) => void;
  onSubmit: () => void;
  submitting: boolean;
  submitLabel: string;
  cancel?: React.ReactNode;
}) {
  const t = useTranslations("recipes");
  const set = <K extends keyof RecipeFormValues>(key: K, value: RecipeFormValues[K]) => onChange({ ...values, [key]: value });
  const [showPicker, setShowPicker] = useState(false);

  // Groups in the order they first appear; lines without one first when they come first.
  const groupOrder: (string | null)[] = [];
  for (const line of values.ingredients) if (!groupOrder.includes(line.group)) groupOrder.push(line.group);
  if (groupOrder.length === 0) groupOrder.push(null);

  const updateLine = (key: string, line: string) =>
    set("ingredients", values.ingredients.map((l) => (l.key === key ? { ...l, line } : l)));
  const removeLine = (key: string) => {
    const rest = values.ingredients.filter((l) => l.key !== key);
    set("ingredients", rest.length > 0 ? rest : [{ key: newKey(), line: "", group: null }]);
  };
  const addLine = (group: string | null) => {
    // After the group's last line, so a new Spitzbuben ingredient lands among the Spitzbuben.
    const lastIndex = values.ingredients.map((l) => l.group).lastIndexOf(group);
    const next = [...values.ingredients];
    next.splice(lastIndex + 1, 0, { key: newKey(), line: "", group });
    set("ingredients", next);
  };

  const updateStep = (key: string, text: string) =>
    set("steps", values.steps.map((s) => (s.key === key ? { ...s, text } : s)));
  const removeStep = (key: string) => {
    const rest = values.steps.filter((s) => s.key !== key);
    set("steps", rest.length > 0 ? rest : [{ key: newKey(), text: "" }]);
  };

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <Card className="p-4 sm:p-6">
        <h2 className={`mb-4 ${TYPE.section}`}>{t("form.sectionBasic")}</h2>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="title">{t("form.fieldTitle")}</Label>
            <Input
              id="title"
              required
              placeholder={t("form.fieldTitlePlaceholder")}
              value={values.title}
              onChange={(e) => set("title", e.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="description">{t("form.fieldDescription")}</Label>
            <Textarea
              id="description"
              placeholder={t("form.fieldDescriptionPlaceholder")}
              value={values.description}
              onChange={(e) => set("description", e.target.value)}
              rows={2}
              className="[field-sizing:content] min-h-[4.5rem]"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>{t("form.fieldImage")}</Label>
            {values.imageUrl || showPicker ? (
              <RecipeImagePicker value={values.imageUrl} onChange={(url) => set("imageUrl", url)} recipeName={values.title} />
            ) : (
              <Button type="button" variant="outline" className="h-auto min-h-11 w-fit max-w-full whitespace-normal [overflow-wrap:anywhere]" onClick={() => setShowPicker(true)}>
                <ImageIcon className="size-4" />
                {t("form.addImage")}
              </Button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 min-[380px]:grid-cols-2 md:grid-cols-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="servings">{t("form.fieldServings")}</Label>
              <Input
                id="servings"
                inputMode="numeric"
                placeholder={t("form.servingsPlaceholder")}
                value={values.servings}
                onChange={(e) => set("servings", e.target.value.replace(/[^\d]/g, ""))}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="prepTime">{t("form.fieldPrepTime")}</Label>
              <Input
                id="prepTime"
                inputMode="numeric"
                placeholder="15"
                value={values.prepTime}
                onChange={(e) => set("prepTime", e.target.value.replace(/[^\d]/g, ""))}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cookTime">{t("form.fieldCookTime")}</Label>
              <Input
                id="cookTime"
                inputMode="numeric"
                placeholder="30"
                value={values.cookTime}
                onChange={(e) => set("cookTime", e.target.value.replace(/[^\d]/g, ""))}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="difficulty">{t("form.fieldDifficulty")}</Label>
              <Select
                value={values.difficulty ?? NONE}
                onValueChange={(v) => set("difficulty", v === NONE ? null : (v as Difficulty))}
              >
                <SelectTrigger id="difficulty">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t("form.difficultyNone")}</SelectItem>
                  <SelectItem value="einfach">{t("difficulty.einfach")}</SelectItem>
                  <SelectItem value="mittel">{t("difficulty.mittel")}</SelectItem>
                  <SelectItem value="schwer">{t("difficulty.schwer")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>{t("form.fieldTags")}</Label>
            <RecipeTagInput value={values.tags} onChange={(tags) => set("tags", tags)} />
          </div>
        </div>
      </Card>

      <Card className="p-4 sm:p-6">
        <h2 className={TYPE.section}>{t("form.sectionIngredients")}</h2>
        <p className="mb-4 mt-1 text-sm text-muted-foreground">{t("form.ingredientsHint")}</p>
        <div className="flex flex-col gap-5">
          {groupOrder.map((group) => (
            <div key={group ?? ""} className="flex flex-col gap-3">
              {group && <h3 className={`${TYPE.label} [overflow-wrap:anywhere]`}>{group}</h3>}
              {values.ingredients
                .filter((l) => l.group === group)
                .map((l, i) => (
                  <div key={l.key}>
                    <div className="flex items-center gap-2">
                      <Input
                        aria-label={t("form.ingredientLineAria", { n: i + 1 })}
                        placeholder={t("form.placeholderLine")}
                        value={l.line}
                        onChange={(e) => updateLine(l.key, e.target.value)}
                        className="min-w-0 flex-1"
                        data-testid="ingredient-line"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-11 shrink-0"
                        onClick={() => removeLine(l.key)}
                        aria-label={t("form.removeIngredientAria")}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                    <LinePreview line={l.line} />
                  </div>
                ))}
              <Button type="button" variant="outline" size="sm" className="h-auto min-h-11 w-fit max-w-full whitespace-normal [overflow-wrap:anywhere]" onClick={() => addLine(group)}>
                <Plus className="size-4" />
                {group ? t("form.addIngredientTo", { group }) : t("form.addIngredient")}
              </Button>
            </div>
          ))}
        </div>
      </Card>

      <Card className="p-4 sm:p-6">
        <h2 className={`mb-4 ${TYPE.section}`}>{t("form.sectionInstructions")}</h2>
        <ol className="flex flex-col gap-3">
          {values.steps.map((step, index) => (
            <li key={step.key} className="flex items-start gap-2">
              <span className="mt-2 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                {index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <Textarea
                  aria-label={t("form.placeholderStep", { n: index + 1 })}
                  placeholder={t("form.placeholderStep", { n: index + 1 })}
                  value={step.text}
                  onChange={(e) => updateStep(step.key, e.target.value)}
                  rows={3}
                  className="[field-sizing:content] min-h-[4.5rem]"
                />
                {step.image_url && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <img
                      src={step.image_url}
                      alt={t("form.stepImageAlt", { step: index + 1 })}
                      className="h-16 w-24 rounded-lg object-cover"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-auto min-h-11 max-w-full whitespace-normal"
                      onClick={() => set("steps", values.steps.map((s) => (s.key === step.key ? { ...s, image_url: undefined } : s)))}
                    >
                      {t("form.removeStepImage")}
                    </Button>
                  </div>
                )}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11 shrink-0"
                onClick={() => removeStep(step.key)}
                aria-label={t("form.removeStepAria", { n: index + 1 })}
              >
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ol>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-3 h-auto min-h-11 max-w-full whitespace-normal"
          onClick={() => set("steps", [...values.steps, { key: newKey(), text: "" }])}
        >
          <Plus className="size-4" />
          {t("form.addStep")}
        </Button>
      </Card>

      <div className="flex flex-col-reverse gap-2 sm:flex-row">
        {cancel}
        <Button type="submit" disabled={!values.title.trim() || submitting} className="h-auto min-h-11 whitespace-normal sm:flex-1">
          <BusyIcon busy={submitting} icon={Save} className="size-4" />
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
