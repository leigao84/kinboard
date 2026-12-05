import { useState, useMemo } from "react";
import { useFamilyDisplayZone } from "@/hooks/use-family-time";
import { familyToday, familyTodayKey } from "@/lib/family-wall-time";
import { getWeekStart, useWeekStart, getWeekDates } from "@/hooks";

/** The week on screen: which one, its days, and the way to the others. */
export function useMealWeek(intlLocale: string) {
  // The family's today (#700) until a week is picked: null = this week.
  const familyZone = useFamilyDisplayZone();
  const [pickedDate, setCurrentDate] = useState<Date | null>(null);
  const currentDate = pickedDate ?? familyToday(familyZone);

  // Calculate week start
  const { weekStartsOn } = useWeekStart();
  const weekStart = useMemo(
    () => getWeekStart(currentDate, weekStartsOn),
    [currentDate, weekStartsOn],
  );
  const weekDates = useMemo(() => getWeekDates(weekStart), [weekStart]);

  // Week navigation
  const goToPrevWeek = () => {
    const newDate = new Date(currentDate);
    newDate.setDate(newDate.getDate() - 7);
    setCurrentDate(newDate);
  };

  const goToNextWeek = () => {
    const newDate = new Date(currentDate);
    newDate.setDate(newDate.getDate() + 7);
    setCurrentDate(newDate);
  };

  const goToCurrentWeek = () => {
    setCurrentDate(null);
  };

  // Format week range for display
  const weekRangeDisplay = useMemo(() => {
    const start = new Date(weekDates[0]);
    const end = new Date(weekDates[6]);
    const startStr = start.toLocaleDateString(intlLocale, {
      day: "numeric",
      month: "short",
    });
    const endStr = end.toLocaleDateString(intlLocale, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    return `${startStr} - ${endStr}`;
  }, [weekDates, intlLocale]);

  // Check if showing current week
  const currentWeekStart = getWeekStart(familyToday(familyZone), weekStartsOn);
  const isCurrentWeek = currentWeekStart === weekStart;

  // Get today's date string
  const today = familyTodayKey(familyZone);

  return {
    currentDate,
    weekStartsOn,
    weekStart,
    weekDates,
    goToPrevWeek,
    goToNextWeek,
    goToCurrentWeek,
    weekRangeDisplay,
    isCurrentWeek,
    today,
  };
}
