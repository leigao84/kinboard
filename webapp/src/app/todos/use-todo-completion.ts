import { useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { useFamilyStore } from "@/stores/family-store";
import { showUndoToast } from "@/lib/undo-toast";
import { restoreFromBin } from "@/lib/recycle-bin";
import { queryKeys, type useDeleteTodo, type useUpdateTodo } from "@/hooks";
import { currentDay, isScheduled, isTurnOpen } from "@/lib/todo-turns";
import type { Person, Todo } from "@/types/database";
import { asksWhoDidIt } from "@/lib/done-by";

/**
 * Ticking, un-ticking and deleting tasks, with "Who did it?" for a tick
 * worth points and the undo after a delete.
 */
export function useTodoCompletion({
  todos,
  people,
  todayKey,
  updateTodo,
  deleteTodo,
}: {
  todos: Todo[] | undefined;
  people: Person[] | undefined;
  todayKey: string;
  updateTodo: ReturnType<typeof useUpdateTodo>;
  deleteTodo: ReturnType<typeof useDeleteTodo>;
}) {
  const t = useTranslations("todos");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();

  // "Who did it?" for a tick worth points (lib/done-by.ts). Un-ticking never
  // asks: it takes back whatever the tick recorded.
  const [pickingFor, setPickingFor] = useState<Todo | null>(null);

  const handleToggleTask = (task: Todo) => {
    const recurring = !!task.recurrence && task.recurrence !== "once";
    const unticking = isScheduled(task)
      ? currentDay(task, todayKey) !== null && !isTurnOpen(task, todayKey)
      : !recurring && task.completed;
    if (!unticking && asksWhoDidIt(task, people ?? [])) {
      setPickingFor(task);
      return;
    }
    void toggleTask(task, null);
  };

  const toggleTask = async (task: Todo, doneBy: string | null) => {
    const { id, completed, recurrence } = task;
    const by = doneBy ? { done_by: doneBy } : {};
    try {
      if (isScheduled(task)) {
        // Taking turns or tracked: a tick marks the open day done, and a
        // second one takes it back while the day is open. The database
        // decides which day that is; our own day goes with it.
        const done = currentDay(task, todayKey) !== null && !isTurnOpen(task, todayKey);
        await updateTodo.mutateAsync({
          id,
          last_completed: done ? null : new Date().toISOString(),
          last_completed_day: todayKey,
          completed: false,
          ...by,
        });
        return;
      }
      // For recurring tasks, update last_completed instead of marking as completed
      if (recurrence && recurrence !== "once") {
        await updateTodo.mutateAsync({
          id,
          last_completed: new Date().toISOString(),
          last_completed_day: todayKey,
          completed: false,
          ...by,
        });
      } else {
        await updateTodo.mutateAsync({
          id,
          completed: !completed,
          ...by,
        });
      }
    } catch (err) {
      toast.error((err as { hint?: string })?.hint === "no_open_turn" ? t("noTurnOpen") : t("toggleFailed"));
    }
  };

  const handleDeleteTask = async (id: string) => {
    const taskSnapshot = (todos || []).find((task) => task.id === id);
    try {
      await deleteTodo.mutateAsync(id);
      if (taskSnapshot) {
        showUndoToast({
          message: t("todoDeleted"),
          undoLabel: tCommon("undo"),
          errorMessage: tCommon("undoFailed"),
          onUndo: async () => {
            if (!family?.id) throw new Error("no family");
            await restoreFromBin(family.id, "todos", taskSnapshot.id);
            queryClient.invalidateQueries({ queryKey: queryKeys.todos(family.id) });
          },
        });
      }
    } catch {
      toast.error(t("deleteFailed"));
    }
  };

  const handleDeleteCompleted = async () => {
    const completedTodos = (todos || []).filter((t) => t.completed);
    if (completedTodos.length === 0) return;
    try {
      await Promise.all(completedTodos.map((t) => deleteTodo.mutateAsync(t.id)));
      toast.success(t("deleteCompletedToast", { count: completedTodos.length }));
    } catch {
      toast.error(t("deleteCompletedFailed"));
    }
  };

  return {
    pickingFor,
    setPickingFor,
    handleToggleTask,
    toggleTask,
    handleDeleteTask,
    handleDeleteCompleted,
  };
}
