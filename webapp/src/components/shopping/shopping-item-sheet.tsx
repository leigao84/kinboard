"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { ChefHat, ImageIcon, Minus, Plus, Search, Trash2, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BOTTOM_SHEET, SHEET_HEADING, SHEET_ACTIONS } from "@/components/ui/sheet-placement";
import { CATEGORIES } from "@/lib/shopping-categories";
import { UNITS, canStepDown, parseAmountInput, stepAmount, unitMessageId } from "@/lib/shopping-list";
import type { OfflineShoppingItem } from "@/hooks/use-offline-shopping";
import type { ItemPatch } from "./use-shopping-actions";
import { SHOP_ORDER } from "@/lib/shopping-list";

const NO_UNIT = "none";

/** A number as the amount field shows it: the family's decimal mark, no grouping. */
function amountText(value: number | null, intlLocale: string): string {
  if (value === null) return "";
  try {
    return new Intl.NumberFormat(intlLocale, { maximumFractionDigits: 2, useGrouping: false }).format(value);
  } catch {
    return String(value);
  }
}

interface ShoppingItemSheetProps {
  item: OfflineShoppingItem | null;
  onOpenChange: (open: boolean) => void;
  intlLocale: string;
  onSave: (item: OfflineShoppingItem, patch: ItemPatch) => Promise<boolean>;
  onDelete: (item: OfflineShoppingItem) => void;
  /** Without it the sheet has no picture section. */
  onSearchImage?: (item: OfflineShoppingItem) => void;
}

/**
 * One item, everything about it: name, amount and unit, category, note,
 * picture, and delete. Drawn like the Home Assistant detail sheet
 * (components/home-assistant/entity-detail-sheet.tsx) and placed by the same
 * rules — a bottom sheet on a phone, a panel docked right on a wide landscape
 * screen, a centred dialog otherwise.
 *
 * It replaces the row's always-on stepper and the ⋮ popover. The stepper
 * added 1 whatever the unit (500 g → 501 g) and deleted the item at zero;
 * here + and − step by what fits the unit and stop short of zero, and the
 * name and amount can finally be corrected after adding.
 *
 * Mounted per item (keyed by its id), so the fields start from the item.
 */
export function ShoppingItemSheet({ item, onOpenChange, intlLocale, onSave, onDelete, onSearchImage }: ShoppingItemSheetProps) {
  const t = useTranslations("shopping");
  const tCategories = useTranslations("shoppingCategories");
  const ids = useId();
  const [name, setName] = useState(item?.name ?? "");
  const [amount, setAmount] = useState(amountText(item?.quantity ?? null, intlLocale));
  const [unit, setUnit] = useState<string>(item?.unit || NO_UNIT);
  const [category, setCategory] = useState(item?.category && CATEGORIES[item.category] ? item.category : "sonstiges");
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<"name" | "amount" | null>(null);

  if (!item) return null;

  const parsed = parseAmountInput(amount);
  const quantity = parsed.ok ? parsed.value : null;
  const unitValue = unit === NO_UNIT ? null : unit;
  const unitLabel = (u: string, count: number) => {
    const id = unitMessageId(u);
    return id ? t(`units.${id}`, { count }) : u;
  };
  // A unit typed freely or merged by an assistant ("Stück + 1 Packung") stays choosable.
  const unitOptions: string[] = [...UNITS];
  if (item.unit && !unitOptions.includes(item.unit)) unitOptions.push(item.unit);

  const step = (direction: 1 | -1) => {
    if (!parsed.ok) return;
    setProblem(null);
    setAmount(amountText(stepAmount(parsed.value, unitValue, direction), intlLocale));
  };

  const save = async () => {
    const trimmed = name.replace(/\s+/g, " ").trim();
    if (!trimmed) return setProblem("name");
    if (!parsed.ok) return setProblem("amount");
    const patch: ItemPatch = {};
    if (trimmed !== item.name) patch.name = trimmed;
    if (quantity !== (item.quantity ?? null)) patch.quantity = quantity;
    const nextUnit = quantity === null ? null : unitValue;
    if (nextUnit !== (item.unit ?? null)) patch.unit = nextUnit;
    if (category !== (item.category ?? "sonstiges")) patch.category = category;
    const nextNotes = notes.trim() || null;
    if (nextNotes !== (item.notes ?? null)) patch.notes = nextNotes;
    if (Object.keys(patch).length === 0) return onOpenChange(false);
    setSaving(true);
    const ok = await onSave(item, patch);
    setSaving(false);
    if (ok) onOpenChange(false);
  };

  const cat = CATEGORIES[category] ?? CATEGORIES.sonstiges;
  const CatIcon = cat.icon;

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        className={`sm:max-w-lg max-h-[min(85vh,calc(100dvh-2rem-var(--safety-banner-offset,0px)))] p-0 flex flex-col ${BOTTOM_SHEET}`}
       
        // The sheet itself takes focus, not the name field: on a phone or the
        // wall a keyboard would otherwise cover the sheet as it opens.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
        data-testid="shopping-item-sheet"
      >
        <DialogHeader className={SHEET_HEADING}>
          <div className="flex items-center gap-3">
            {item.image_url ? (
              <div className="relative size-12 shrink-0 overflow-hidden rounded-xl bg-muted">
                <img src={item.image_url} alt="" className="size-full object-cover" />
              </div>
            ) : (
              <div className="rounded-xl p-3" style={{ backgroundColor: `${cat.color}20`, color: cat.color }}>
                <CatIcon className="size-5" strokeWidth={1.75} aria-hidden="true" />
              </div>
            )}
            <div className="min-w-0">
              <DialogTitle className="text-left [overflow-wrap:anywhere]">{item.name}</DialogTitle>
              <DialogDescription className="text-left">
                {tCategories(cat.labelKey)}
                {item.recipe_id && (
                  <span className="ml-2 inline-flex items-center gap-1">
                    <ChefHat className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    {t("recipeTooltip")}
                  </span>
                )}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-5 px-4 pb-5 pt-3 sm:px-6">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-name`}>{t("sheet.name")}</Label>
              <Input
                id={`${ids}-name`}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setProblem(null);
                }}
                aria-invalid={problem === "name" || undefined}
                autoComplete="off"
              />
              {problem === "name" && <p className="text-sm text-destructive">{t("sheet.nameRequired")}</p>}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-amount`}>{t("sheet.amount")}</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-11 shrink-0"
                  onClick={() => step(-1)}
                  disabled={!parsed.ok || !canStepDown(quantity, unitValue)}
                  aria-label={t("decreaseAria", { name: item.name })}
                >
                  <Minus className="size-4" />
                </Button>
                <Input
                  id={`${ids}-amount`}
                  inputMode="decimal"
                  value={amount}
                  placeholder={t("sheet.noAmount")}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    setProblem(null);
                  }}
                  aria-invalid={problem === "amount" || !parsed.ok || undefined}
                  className="h-11 min-w-0 flex-[1_1_6rem] text-center tabular-nums"
                  autoComplete="off"
                  data-testid="shopping-sheet-amount"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-11 shrink-0"
                  onClick={() => step(1)}
                  disabled={!parsed.ok}
                  aria-label={t("increaseAria", { name: item.name })}
                >
                  <Plus className="size-4" />
                </Button>
                <Select value={unit} onValueChange={setUnit}>
                  <SelectTrigger className="h-auto min-h-11 min-w-0 flex-[1_0_8rem] whitespace-normal text-left [overflow-wrap:anywhere] [&>span]:line-clamp-none" aria-label={t("sheet.unit")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_UNIT}>{t("sheet.noUnit")}</SelectItem>
                    {unitOptions.map((u) => (
                      <SelectItem key={u} value={u}>
                        {unitLabel(u, quantity ?? 2)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {problem === "amount" || !parsed.ok ? (
                <p className="text-sm text-destructive">{t("sheet.amountInvalid")}</p>
              ) : (
                quantity !== null && (
                  <button
                    type="button"
                    className="self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground min-h-11 sm:min-h-0"
                    onClick={() => setAmount("")}
                  >
                    {t("sheet.clearAmount")}
                  </button>
                )
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-category`}>{t("editCategory")}</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger id={`${ids}-category`} className="h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SHOP_ORDER.map((key) => {
                    const c = CATEGORIES[key];
                    const Icon = c.icon;
                    return (
                      <SelectItem key={key} value={key}>
                        <span className="flex items-center gap-2">
                          <Icon className="size-4" style={{ color: c.color }} aria-hidden="true" />
                          {tCategories(c.labelKey)}
                        </span>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-notes`}>{t("editNotes")}</Label>
              <Input
                id={`${ids}-notes`}
                value={notes}
                placeholder={t("editNotesPlaceholder")}
                onChange={(e) => setNotes(e.target.value)}
                autoComplete="off"
              />
            </div>

            {onSearchImage && (
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium leading-none">{t("sheet.picture")}</span>
                <div className="flex items-center gap-3">
                  <div className="relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted/40 text-muted-foreground">
                    {item.image_url ? (
                      <img src={item.image_url} alt="" className="absolute inset-0 size-full object-cover" />
                    ) : (
                      <ImageIcon className="size-5" strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </div>
                  <Button type="button" variant="outline" className="h-11" onClick={() => onSearchImage(item)}>
                    <Search className="mr-2 size-4" aria-hidden="true" />
                    {t("imageSearchTooltip")}
                  </Button>
                  {item.image_url && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-11"
                      aria-label={t("imageRemoveAria")}
                      onClick={() => void onSave(item, { image_url: null })}
                    >
                      <X className="size-4" />
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        </ScrollArea>

        <div className={SHEET_ACTIONS}>
          <Button
            type="button"
            variant="outline"
            className="h-11 text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => {
              onOpenChange(false);
              onDelete(item);
            }}
          >
            <Trash2 className="mr-2 size-4" aria-hidden="true" />
            {t("sheet.delete")}
          </Button>
          <Button type="button" className="ml-auto h-11 min-w-28" onClick={() => void save()} disabled={saving}>
            {t("editSave")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
