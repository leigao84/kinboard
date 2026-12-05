import {
  Repeat,
  Repeat1,
  Repeat2,
  CalendarClock,
  CalendarDays,
  type LucideIcon,
} from "lucide-react";
import { formatRecurrenceDays } from "@/lib/todo-recurrence";

// Priority types and config
export type Priority = "low" | "medium" | "high";
// "custom" is the form's name for picked weekdays; it is stored as "days:MO,TU,...".
export type RecurrenceType = "once" | "daily" | "weekly" | "biweekly" | "monthly" | "custom";

export const RECURRENCE_ICON_MAP: Record<RecurrenceType, LucideIcon | null> = {
  once: null,
  daily: Repeat,
  weekly: Repeat1,
  biweekly: Repeat2,
  monthly: CalendarClock,
  custom: CalendarDays,
};

// The form's choice as stored: picked days become "days:MO,TU,..." -- or
// "daily" when all seven are picked.
export const storedRecurrence = (type: RecurrenceType, days: number[]) =>
  type === "custom" ? formatRecurrenceDays(days) ?? "once" : type;

// The two options only mean anything on a repeating task; a rotation with
// nobody in it is no rotation.
export const turnFields = (type: RecurrenceType, turns: string[] | null, track: boolean) =>
  type === "once"
    ? { rotation_person_ids: null, track_completion: false }
    : { rotation_person_ids: turns && turns.length > 0 ? turns : null, track_completion: track };
