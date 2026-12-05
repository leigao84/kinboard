"use client";

import { getISOWeek } from "date-fns";
import { motion } from "framer-motion";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

/** Last week, this week, next week: the card above the plan. */
export function MealWeekNav({
  weekStart,
  weekRangeDisplay,
  isCurrentWeek,
  goToPrevWeek,
  goToNextWeek,
  goToCurrentWeek,
}: {
  weekStart: string;
  weekRangeDisplay: string;
  isCurrentWeek: boolean;
  goToPrevWeek: () => void;
  goToNextWeek: () => void;
  goToCurrentWeek: () => void;
}) {
  const t = useTranslations("meals");
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.1 }}
      className="mb-6"
    >
      <Card><CardContent className="p-4">
        <div className="flex items-center justify-between">
          <Button variant="ghost" size="icon" onClick={goToPrevWeek} aria-label={t("prevWeekAria")}>
            <ChevronLeft className="size-5" />
          </Button>

          <div className="flex items-center gap-3">
            <h2 className="text-xl font-semibold">{weekRangeDisplay}</h2>
            <Badge variant="secondary" className="text-xs">
              {t("weekNumber", { number: getISOWeek(new Date(weekStart + "T12:00:00")) })}
            </Badge>
            {!isCurrentWeek && (
              <Button variant="outline" size="sm" onClick={goToCurrentWeek}>
                {t("backToCurrentWeek")}
              </Button>
            )}
          </div>

          <Button variant="ghost" size="icon" onClick={goToNextWeek} aria-label={t("nextWeekAria")}>
            <ChevronRight className="size-5" />
          </Button>
        </div>
      </CardContent></Card>
    </motion.div>
  );
}
