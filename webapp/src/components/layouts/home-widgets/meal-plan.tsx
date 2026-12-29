"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { Clock, Utensils, UtensilsCrossed } from "lucide-react";
import { MEAL_TYPE_COLORS, MEAL_TYPE_ICONS, usePrepTimeLabel, useTodayMeals } from "@/components/widgets/meal-plan-widget";
import type { MealType } from "@/types/database";
import { CountBadge, HOME_ROW, HomeEmptyLine, HomeList, TARGET_H } from "./list-shared";
import type { HomeWidgetProps } from "./shared";
import { HomeCard } from "./frame";

type Meal = ReturnType<typeof useTodayMeals>["todayMeals"][number];

const keyOf = (m: Meal) => m.id;

/** The row is a link, so it is a touch target of its own. */
const ROW = `${HOME_ROW} ${TARGET_H}`;

/** Today's meals in the order of the day, as many as fit. A row opens that meal; "+n" and the title open /meals. */
export function MealPlanHomeWidget({ editing }: HomeWidgetProps) {
  const t = useTranslations("mealPlanWidget");
  const { todayMeals, mealTypeLabels, isError, unread } = useTodayMeals();
  const prepTimeLabel = usePrepTimeLabel();

  const renderItem = (entry: Meal) => {
    const mealType = entry.meal_type as MealType;
    const Icon = MEAL_TYPE_ICONS[mealType] || UtensilsCrossed;
    const color = MEAL_TYPE_COLORS[mealType] || "#6b7280";
    const title = entry.recipe?.title || entry.note || mealTypeLabels[mealType];
    const prepTime = entry.recipe?.total_time_minutes;
    const body = (
      <>
        <span className="shrink-0 rounded-[0.4em] p-[0.3em]" style={{ backgroundColor: `${color}22`, color }}>
          <Icon className="size-[0.9em]" strokeWidth={1.75} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="break-words home-body font-medium leading-snug">{title}</p>
          <p className="flex flex-wrap items-center gap-x-[0.5em] home-meta text-muted-foreground">
            <span>{mealTypeLabels[mealType]}</span>
            {prepTime ? (
              <span className="flex items-center gap-[0.2em] tabular-nums">
                <Clock className="size-[0.9em]" aria-hidden="true" />
                {prepTimeLabel(prepTime)}
              </span>
            ) : null}
          </p>
        </div>
      </>
    );
    // A tap opens that meal on the meal plan; not while the layout is being arranged.
    return editing ? (
      <div className={ROW}>{body}</div>
    ) : (
      <Link href={`/meals?meal=${entry.id}`} prefetch={false} className={`${ROW} transition-colors hover:bg-accent/50`} data-home-meal-row>
        {body}
      </Link>
    );
  };

  return (
    <HomeCard list
      testId="home-widget-mealPlan"
      icon={Utensils}
      title={t("title")}
      href="/meals"
      badge={<CountBadge count={todayMeals.length} />}
      editing={editing}
    >
      <HomeList items={todayMeals} keyOf={keyOf} renderItem={renderItem}
        read={{ loading: unread, failed: isError && unread }}
        empty={<HomeEmptyLine text={t("emptyTitle")} />} href="/meals" />
    </HomeCard>
  );
}
