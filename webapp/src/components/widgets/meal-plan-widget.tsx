"use client";

import { useMemo } from "react";
import { motion } from "framer-motion";
import {
  UtensilsCrossed,
  Utensils,
  Coffee,
  Sunset,
  Cookie,
  ChevronRight,
  Clock,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { WidgetCard } from "@/components/widget-card";
import Link from "@/components/intent-link";
import { useMealPlan, getWeekStart, useWeekStart, useToday } from "@/hooks";
import type { MealType } from "@/types/database";
import { useEntrance } from "@/hooks/use-entrance";
import { formatRecipeTime } from "@/lib/recipe-time";

interface MealPlanWidgetProps {
  className?: string;
}

export const MEAL_TYPE_ICONS: Record<MealType, typeof Coffee> = {
  breakfast: Coffee,
  lunch: UtensilsCrossed,
  dinner: Sunset,
  snack: Cookie,
};

export const MEAL_TYPE_COLORS: Record<MealType, string> = {
  breakfast: "#f59e0b",
  lunch: "#3b82f6",
  dinner: "#8b5cf6",
  snack: "#10b981",
};

// Ordered meal types for display
const MEAL_ORDER: MealType[] = ["breakfast", "lunch", "dinner", "snack"];

function MealPlanWidgetSkeleton() {
  const t = useTranslations("mealPlanWidget");
  return (
    <Card aria-label={t("loadingAria")} aria-busy="true">
      <CardContent className="flex flex-col gap-2 p-4">
        <div className="flex items-center gap-2">
          <Skeleton className="size-5 rounded" />
          <Skeleton className="h-5 w-28" />
        </div>
        <Skeleton className="h-10 rounded-lg" />
        <Skeleton className="h-10 rounded-lg" />
        <Skeleton className="h-10 rounded-lg" />
      </CardContent>
    </Card>
  );
}

function toLocalDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Today's meals in the order of the day, re-read when the day rolls over (a
 * kiosk stays on past midnight), with the meal types' names. Shared by the
 * Home card and Home's meal plan box.
 */
export function useTodayMeals() {
  const tMealType = useTranslations("meals.mealType");
  const mealTypeLabels: Record<MealType, string> = {
    breakfast: tMealType("breakfast"),
    lunch: tMealType("lunch"),
    dinner: tMealType("dinner"),
    snack: tMealType("snack"),
  };

  const now = useToday();
  const today = useMemo(() => toLocalDateString(new Date(now)), [now]);
  const { weekStartsOn } = useWeekStart();
  const weekStart = useMemo(() => getWeekStart(new Date(now), weekStartsOn), [now, weekStartsOn]);

  const { data, isLoading, isError } = useMealPlan(weekStart);

  const todayMeals = useMemo(() => {
    if (!data?.entries) return [];
    return data.entries
      .filter((entry) => entry.date === today)
      .sort((a, b) => {
        const orderA = MEAL_ORDER.indexOf(a.meal_type as MealType);
        const orderB = MEAL_ORDER.indexOf(b.meal_type as MealType);
        return orderA - orderB;
      });
  }, [data, today]);

  return { todayMeals, mealTypeLabels, isLoading, isError, unread: data === undefined };
}

/** "25 Min.", "1 Std. 30 Min.": a recipe's total time, written as the recipes and the meal plan write it. */
export function usePrepTimeLabel() {
  const tRecipes = useTranslations("recipes");
  return (minutes: number): string => formatRecipeTime(tRecipes, minutes) ?? "";
}

export function MealPlanWidget({ className = "" }: MealPlanWidgetProps) {
  const entrance = useEntrance({ y: 20, delay: 0.5, duration: 0.5 });
  const t = useTranslations("mealPlanWidget");
  const { todayMeals, mealTypeLabels, isLoading, isError } = useTodayMeals();
  const prepTimeLabel = usePrepTimeLabel();

  if (isLoading) {
    return <MealPlanWidgetSkeleton />;
  }

  if (isError) {
    return (
      <Card className={`accent-border-top h-full ${className}`}>
        <CardContent className="p-4">
          <div className="mb-4 flex items-center gap-3">
            <span className="icon-badge">
              <Utensils className="size-5" strokeWidth={1.75} aria-hidden="true" />
            </span>
            <h3 className="font-display text-lg font-semibold leading-tight">{t("title")}</h3>
          </div>
          <div className="flex flex-col items-center justify-center py-4 text-muted-foreground">
            <UtensilsCrossed className="mb-2 size-8 text-destructive/40" />
            <p className="text-sm">{t("errorMessage")}</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <motion.div
      {...entrance}
    >
      <WidgetCard
        icon={Utensils}
        title={t("title")}
        headerRight={
          <>
            {todayMeals.length > 0 && (
              <Badge variant="neutral" className="h-5 px-1.5 py-0 text-3xs font-medium">
                {todayMeals.length}
              </Badge>
            )}
            <Link
              href="/meals"
              className="rounded-lg p-1 transition-colors hover:bg-accent/50"
              aria-label={t("weekplanLink")}
            >
              <ChevronRight className="size-4 text-muted-foreground" />
            </Link>
          </>
        }
        className={`h-full ${className}`}
      >
        {todayMeals.length === 0 ? (
          <Link
            href="/meals"
            className="group flex flex-col items-center justify-center py-4 text-muted-foreground transition-colors hover:text-foreground"
          >
            <Utensils className="mb-2 size-8 text-primary/20" strokeWidth={1.75} />
            <p className="text-sm">{t("emptyTitle")}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("emptyDescription")}</p>
          </Link>
        ) : (
          <div className="flex flex-col gap-2">
            {todayMeals.map((entry) => {
              const mealType = entry.meal_type as MealType;
              const Icon = MEAL_TYPE_ICONS[mealType] || UtensilsCrossed;
              const color = MEAL_TYPE_COLORS[mealType] || "#6b7280";
              const title = entry.recipe?.title || entry.note || mealTypeLabels[mealType];
              const prepTime = entry.recipe?.total_time_minutes;
              return (
                <Link
                  key={entry.id}
                  href={`/meals?meal=${entry.id}`}
                  prefetch={false}
                  className="flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 elev-sm transition-colors hover:bg-accent/50"
                >
                  <span
                    className="shrink-0 rounded-lg p-1.5"
                    style={{ backgroundColor: `${color}22`, color }}
                  >
                    <Icon className="size-4" strokeWidth={1.75} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{title}</p>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span>{mealTypeLabels[mealType]}</span>
                      {prepTime && (
                        <span className="flex items-center gap-0.5 tabular-nums">
                          <Clock className="size-2.5" />
                          {prepTimeLabel(prepTime)}
                        </span>
                      )}
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </WidgetCard>
    </motion.div>
  );
}
