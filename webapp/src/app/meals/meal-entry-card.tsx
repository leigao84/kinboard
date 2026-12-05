"use client";

import { useState, useCallback, useRef } from "react";
import { useTranslations } from "next-intl";
import {
  ChefHat,
  MoreVertical,
  Clock,
  Users,
  ShoppingCart,
  ArrowRight,
  Trash2,
  Edit,
  GripVertical,
  CalendarDays,
} from "lucide-react";
import {
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatRecipeTime } from "@/lib/recipe-time";
import type { MealPlanEntryWithRecipe } from "@/types/database";
import { pressable } from "@/lib/pressable";

// Draggable meal entry card
export function MealEntryCard({
  entry,
  onAction,
  isDragging = false,
}: {
  entry: MealPlanEntryWithRecipe;
  onAction: (action: string) => void;
  isDragging?: boolean;
}) {
  const t = useTranslations("meals");
  // formatRecipeTime's keys live in the "recipes" namespace.
  const tRecipes = useTranslations("recipes");
  const [menuOpen, setMenuOpen] = useState(false);
  const longPressTimer = useRef<NodeJS.Timeout | null>(null);
  const isLongPress = useRef(false);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
  } = useSortable({ id: entry.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  // Long press handlers for touch devices
  const handleTouchStart = useCallback(() => {
    isLongPress.current = false;
    longPressTimer.current = setTimeout(() => {
      isLongPress.current = true;
      setMenuOpen(true);
      // Haptic feedback
      if ("vibrate" in navigator) {
        navigator.vibrate(10);
      }
    }, 350);
  }, []);

  const handleTouchEnd = useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }, []);

  const handleTouchMove = useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }, []);

  // Click handler - open detail view (only if not long press)
  const handleClick = useCallback(() => {
    if (!isLongPress.current) {
      onAction("view");
    }
    isLongPress.current = false;
  }, [onAction]);

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`group relative min-w-0 ${isDragging ? "opacity-50" : ""}`}
    >
      <Card className="cursor-pointer hover:ring-1 hover:ring-primary/50 transition-all">
          <CardContent className="p-2">
        {/* Grip and overflow menu are positioned, not in flow. In a 7-column
            week grid a cell is ~127px wide; a 12px grip, a 24px menu button and
            two 8px gaps took 52px of the ~85px of usable width, leaving the dish
            name 33px — which is why it rendered as "Sp…" (audit KB-03). Taking
            both out of flow gives the title the whole card; `pr-9` on the text
            column keeps line 1 clear of the controls. */}
        <div className="relative">
          <div
            {...attributes}
            {...listeners}
            // Hover-revealed on pointer devices, like the overflow menu.
            // Reserving permanent width for controls that are invisible until
            // hover was the last thing keeping "Bolognese" — a single 74px
            // word — wider than its 61px column (audit KB-03).
            //
            // On the card's left edge, the whole height of it. It used to sit
            // right under the menu button, inside that button's 44px hit area
            // (hit-44), which took every press but one on the grip's bottom
            // edge: with a mouse the meal could hardly be dragged at all.
            // Here the two are a card's width apart, each with its own target.
            // It sits in the card's left padding, so the dish name keeps its
            // width (even 4px less wrapped "45 min · 4" on the wall panel's
            // grid). touch-none: without it a finger's move scrolls the
            // page, the browser cancels the pointer, and dnd-kit drops the drag
            // where it began, so on a phone the meal never moved.
            className="absolute -left-3 top-0 bottom-0 z-10 flex w-3 touch-none items-center justify-center text-muted-foreground/50 hover:text-muted-foreground cursor-grab opacity-60 transition-opacity can-hover:opacity-0 can-hover:group-hover:opacity-100 can-hover:group-focus-within:opacity-100"
          >
            <GripVertical className="size-3" />
          </div>

          <div
            className="min-w-0 pr-6 sm:pr-0"
            // eslint-disable-next-line react-hooks/refs -- pressable() only puts handleClick on onClick/onKeyDown; it reads isLongPress on a press, never during render
            {...pressable(handleClick)}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            onTouchMove={handleTouchMove}
          >
            {entry.recipe ? (
              // Stacked, not side-by-side. A 7-column week grid leaves roughly
              // 130px per cell; the old row put a 40px thumbnail and the menu
              // button on the same line as the title, leaving ~33px for it —
              // enough for "Sp…". Measured scrollWidth 74px vs clientWidth 33px,
              // identical in de/en/fr, so it was structural rather than text
              // expansion (audit KB-03). The dish name is the only thing anyone
              // reads here at a distance, so it now gets the full width and the
              // thumbnail is dropped from the week grid entirely.
              <>
                <p className="text-base font-medium leading-tight line-clamp-2">
                  {entry.recipe.title}
                </p>
                {/* Metadata wraps instead of squeezing: now that the title owns
                    its own row, nothing here can steal width from it. */}
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                  {entry.recipe.total_time_minutes && (
                    <span className="flex items-center gap-0.5">
                      <Clock className="size-3 shrink-0" />
                      {/* Was `${minutes}m`, which rendered an overnight dough as
                          "1440m" (audit KB-14). */}
                      {formatRecipeTime(tRecipes, entry.recipe.total_time_minutes)}
                    </span>
                  )}
                  {entry.servings && (
                    <span className="flex items-center gap-0.5">
                      <Users className="size-3 shrink-0" />
                      {entry.servings}
                    </span>
                  )}
                </div>
              </>
            ) : entry.note ? (
              <p className="text-sm text-muted-foreground italic line-clamp-3">
                {entry.note}
              </p>
            ) : null}
          </div>

          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="hit-44 absolute right-0 top-0 z-10 size-6 opacity-60 can-hover:opacity-0 can-hover:group-hover:opacity-100 can-hover:group-focus-within:opacity-100 transition-opacity"
                aria-label={t("entryOptionsAria")}
              >
                <MoreVertical className="size-3" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {entry.recipe && (
                <DropdownMenuItem onClick={() => onAction("view")}>
                  <ChefHat className="size-4 mr-2" />
                  {t("menuViewDetails")}
                </DropdownMenuItem>
              )}
              {entry.note && !entry.recipe && (
                <DropdownMenuItem onClick={() => onAction("edit")}>
                  <Edit className="size-4 mr-2" />
                  {t("menuEdit")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => onAction("postpone")}>
                <ArrowRight className="size-4 mr-2" />
                {t("menuPostpone")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onAction("reschedule")}>
                <CalendarDays className="size-4 mr-2" />
                {t("menuReschedule")}
              </DropdownMenuItem>
              {entry.recipe && (
                <DropdownMenuItem onClick={() => onAction("shopping")}>
                  <ShoppingCart className="size-4 mr-2" />
                  {t("menuShopping")}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => onAction("delete")}
                className="text-destructive"
              >
                <Trash2 className="size-4 mr-2" />
                {t("menuDelete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
          </CardContent>
        </Card>
    </div>
  );
}
