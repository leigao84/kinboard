import { useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { useFamilyStore } from "@/stores/family-store";
import { showUndoToast } from "@/lib/undo-toast";
import { restoreFromBin } from "@/lib/recycle-bin";
import { createClient } from "@/lib/db/client";
import { queryKeys, type useDeleteTodo, type useUpdateTodo } from "@/hooks";
import { currentDay, isScheduled, isTurnOpen } from "@/lib/todo-turns";
import { isDoneToday } from "@/lib/todo-due";
import type { Person, Todo } from "@/types/database";
import { asksWhoDidIt } from "@/lib/done-by";

/** How many tasks one "Delete completed" request names: a long id list outgrows the request line. */
const DELETE_BATCH = 100;

/**
 * Ticking, un-ticking and deleting tasks, with "Who did it?" for a tick
 * worth points and the undo after a delete.
 */
export function useTodoCompletion({
  todos,
  people,
  todayKey,
  timeZone,
  updateTodo,
  deleteTodo,
}: {
  todos: Todo[] | undefined;
  people: Person[] | undefined;
  todayKey: string;
  timeZone: string | undefined;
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
  // The rows whose tick is being saved. Only their own buttons wait: one
  // shared "saving" used to disable every tick on the page, and quick taps
  // on three chores dropped two of them.
  const [pendingIds, setPendingIds] = useState<ReadonlyMap<string, boolean>>(new Map());
  const isPending = (id: string) => pendingIds.has(id);
  /** What the tap makes of a row, shown at once; the row as it was is back when the save fails. */
  const tickedTo = (id: string) => pendingIds.get(id);
  const [deletingCompleted, setDeletingCompleted] = useState(false);

  /** Whether a tap on this row takes a tick back rather than making one. */
  const isUnticking = (task: Todo) => {
    const recurring = !!task.recurrence && task.recurrence !== "once";
    if (isScheduled(task)) return currentDay(task, todayKey) !== null && !isTurnOpen(task, todayKey);
    if (recurring) return isDoneToday(task, new Date(), todayKey, timeZone);
    return task.completed;
  };

  const handleToggleTask = (task: Todo) => {
    if (isPending(task.id)) return;
    if (!isUnticking(task) && asksWhoDidIt(task, people ?? [])) {
      setPickingFor(task);
      return;
    }
    void toggleTask(task, null);
  };

  const toggleTask = async (task: Todo, doneBy: string | null) => {
    const { id, completed, recurrence } = task;
    const by = doneBy ? { done_by: doneBy } : {};
    setPendingIds((prev) => new Map(prev).set(id, !isUnticking(task)));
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
        if (isDoneToday(task, new Date(), todayKey, timeZone)) {
          // Ticked today: a second tap takes it back, and sends nothing
          // else. The database undoes it fully (129_todo_plain_take_back.sql):
          // back to the tick before and whoever did it, from the task log,
          // today's points gone, logged as taken back. A time sent here
          // could read as a tick on a screen that had not seen another
          // screen's take-back yet.
          await updateTodo.mutateAsync({ id, last_completed: null });
          return;
        }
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
    } finally {
      setPendingIds((prev) => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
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

  /**
   * "Delete completed": the ticked-off tasks go to the recycle bin in a few
   * requests of up to DELETE_BATCH each -- one DELETE per task let some go
   * and others stay when one failed, and one request naming every id can
   * outgrow the request line. The toast brings back whatever went, also
   * when a later batch failed.
   */
  const handleDeleteCompleted = async () => {
    const ids = (todos || []).filter((task) => task.completed).map((task) => task.id);
    if (ids.length === 0 || !family?.id) return;
    const familyId = family.id;
    setDeletingCompleted(true);
    const gone: string[] = [];
    try {
      const db = createClient();
      for (let i = 0; i < ids.length; i += DELETE_BATCH) {
        const batch = ids.slice(i, i + DELETE_BATCH);
        const { error } = await db.from("todos").delete().eq("family_id", familyId).in("id", batch);
        if (error) throw error;
        gone.push(...batch);
      }
    } catch {
      toast.error(t("deleteCompletedFailed"));
    } finally {
      setDeletingCompleted(false);
      if (gone.length > 0) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.todos(familyId) });
        void queryClient.invalidateQueries({ queryKey: ["todo-events", familyId] });
        showUndoToast({
          message: t("deleteCompletedToast", { count: gone.length }),
          undoLabel: tCommon("undo"),
          errorMessage: tCommon("undoFailed"),
          onUndo: async () => {
            for (const id of gone) await restoreFromBin(familyId, "todos", id);
            queryClient.invalidateQueries({ queryKey: queryKeys.todos(familyId) });
          },
        });
      }
    }
  };

  return {
    pickingFor,
    setPickingFor,
    handleToggleTask,
    toggleTask,
    isPending,
    tickedTo,
    handleDeleteTask,
    handleDeleteCompleted,
    deletingCompleted,
  };
}
