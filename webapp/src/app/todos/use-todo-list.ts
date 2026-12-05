import { useMemo } from "react";
import { comparePriority } from "@/lib/todo-priority";
import {
  isRecurringTaskDue,
  nextMonthlyDueKey,
  nextWeekdayDueDate,
  recurrenceWeekdays,
} from "@/lib/todo-recurrence";
import { matchesStatus, todoCounts } from "@/lib/todo-counts";
import { isScheduled, nextTurnDay, todayPerson } from "@/lib/todo-turns";
import type { Person, Todo } from "@/types/database";
import type { TodoFilters } from "./use-todo-filters";

/**
 * The list as the page shows it: filtered, sorted, counted, and when each
 * task is next due. todayKey is the family's day (useFamilyTimeZone).
 */
export function useTodoList({
  todos,
  people,
  todayKey,
  timeZone,
  filterPerson,
  filterStatus,
  filterRecurrence,
}: {
  todos: Todo[] | undefined;
  people: Person[] | undefined;
  todayKey: string;
  timeZone: string | undefined;
} & Pick<TodoFilters, "filterPerson" | "filterStatus" | "filterRecurrence">) {
  const getPersonById = (id: string | null) =>
    people?.find((p) => p.id === id);
  // A rotating task is today's person's.
  const personOf = (task: Todo) => todayPerson(task, todayKey);


  // Get effective due date considering recurrence
  const getEffectiveDueDate = (todo: Todo): Date | null => {
    if (!todo.recurrence || todo.recurrence === "once") {
      return todo.due_date ? new Date(todo.due_date) : null;
    }

    // Taking turns or tracked: the open day while it is not done, else the next.
    if (isScheduled(todo)) {
      const day = nextTurnDay(todo, todayKey);
      if (!day) return null;
      const [y, m, d] = day.split("-").map(Number);
      return new Date(y, m - 1, d);
    }

    // Picked weekdays: the first picked day since it was last done or made.
    const pickedDays = recurrenceWeekdays(todo.recurrence);
    if (pickedDays) return nextWeekdayDueDate(todo, pickedDays, new Date(), timeZone);

    if (!todo.last_completed) {
      return todo.due_date ? new Date(todo.due_date) : new Date();
    }

    // Monthly: the same date each month (lib/todo-recurrence.ts).
    if (todo.recurrence === "monthly") {
      const day = nextMonthlyDueKey(todo, timeZone);
      if (!day) return null;
      const [y, m, d] = day.split("-").map(Number);
      return new Date(y, m - 1, d);
    }

    const lastCompleted = new Date(todo.last_completed);
    switch (todo.recurrence) {
      case "daily":
        return new Date(lastCompleted.getTime() + 1 * 24 * 60 * 60 * 1000);
      case "weekly":
        return new Date(lastCompleted.getTime() + 7 * 24 * 60 * 60 * 1000);
      case "biweekly":
        return new Date(lastCompleted.getTime() + 14 * 24 * 60 * 60 * 1000);
      default:
        return null;
    }
  };

  // Filter tasks (memoized)
  const filteredTasks = useMemo(() => (todos || []).filter((task) => {
    if (filterPerson !== "all" && personOf(task) !== filterPerson) return false;
    // Open and done as the counts above the list say (lib/todo-counts.ts).
    if (!matchesStatus(task, filterStatus, new Date(), timeZone)) return false;
    if (filterRecurrence === "recurring" && (!task.recurrence || task.recurrence === "once")) return false;
    if (filterRecurrence === "once" && task.recurrence && task.recurrence !== "once") return false;
    return true;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- personOf reads todayKey, which is today
  }), [todos, filterPerson, filterStatus, filterRecurrence, todayKey]);

  // Sort: incomplete first, then by priority, then by due date (memoized)
  const sortedTasks = useMemo(() => [...filteredTasks].sort((a, b) => {
    // Completed one-time tasks go to the bottom
    if (a.completed !== b.completed) return a.completed ? 1 : -1;

    // Due recurring tasks come first
    const aRecurringDue = isRecurringTaskDue(a, new Date(), timeZone);
    const bRecurringDue = isRecurringTaskDue(b, new Date(), timeZone);
    if (aRecurringDue !== bRecurringDue) return aRecurringDue ? -1 : 1;

    const byPriority = comparePriority(a, b);
    if (byPriority !== 0) return byPriority;

    const aEffectiveDue = getEffectiveDueDate(a);
    const bEffectiveDue = getEffectiveDueDate(b);
    if (aEffectiveDue && bEffectiveDue) {
      return aEffectiveDue.getTime() - bEffectiveDue.getTime();
    }
    return aEffectiveDue ? -1 : 1;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- getEffectiveDueDate reads todayKey, which is today
  }), [filteredTasks, todayKey]);

  // Open and done as the Home widget counts them: a recurring task done until
  // it comes round again is done, not open (lib/todo-counts.ts). Only
  // "Delete completed" counts ticked-off rows, which is what it removes.
  const { totalCount, doneCount, completedCount, activeCount, recurringCount } = useMemo(() => {
    const counts = todoCounts(todos || [], new Date(), timeZone);
    return {
      totalCount: counts.total,
      doneCount: counts.done,
      completedCount: counts.completed,
      activeCount: counts.open,
      recurringCount: counts.recurring,
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- isTodoOpen reads the clock; todayKey moves the counts on with the day
  }, [todos, todayKey]);

  return {
    getPersonById,
    personOf,
    getEffectiveDueDate,
    sortedTasks,
    totalCount,
    doneCount,
    completedCount,
    activeCount,
    recurringCount,
  };
}
