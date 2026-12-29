import { useMemo } from "react";
import { useKept } from "@/hooks/use-page-memory";
import { useFamilyDisplayZone } from "@/hooks/use-family-time";
import { familyToday, familyTodayKey } from "@/lib/family-wall-time";
import { getWeekStart, useWeekStart, getWeekDates } from "@/hooks";
import { dayAsDate } from "@/lib/meal-plan";

/** The week on screen: which one, its days, and the way to the others. */
export function useMealWeek(intlLocale: string) {
  // The family's today (#700) until a week is picked: null = this week.
  const familyZone = useFamilyDisplayZone();
  const [pickedDate, setCurrentDate] = useKept<Date | null>("week", null);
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

  /** The week a day ("2026-12-14") is in: a link to a meal in another week. */
  const goToDay = (dateKey: string) => setCurrentDate(dayAsDate(dateKey));

  // "7.–13. Dez.", "29. Dez. – 4. Jan.": one range, as the locale writes it.
  // It was "7. Dez. - 13. Dez. 2026", which broke into five lines on a phone.
  const weekRangeDisplay = useMemo(() => {
    const start = new Date(weekDates[0] + "T12:00:00");
    const end = new Date(weekDates[6] + "T12:00:00");
    const format = new Intl.DateTimeFormat(intlLocale, { day: "numeric", month: "short" });
    try {
      return format.formatRange(start, end);
    } catch {
      return `${format.format(start)} – ${format.format(end)}`;
    }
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
    goToDay,
    weekRangeDisplay,
    isCurrentWeek,
    today,
  };
}
