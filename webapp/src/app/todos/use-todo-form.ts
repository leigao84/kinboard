import { useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useShowSaved } from "@/hooks/use-show-saved";
import type { useCreateTodo, useUpdateTodo } from "@/hooks";
import type { Todo } from "@/types/database";
import { refusedPointsLimit } from "@/lib/task-points-limit";
import type { PointsPinRequest } from "./todo-points-pin";
import { EMPTY_TODO_FORM, cannotSave, fieldsFromTodo, todoChanges, todoPayload, usesMore, type TodoFormFields } from "./todo-options";

/**
 * The task sheet's state: new or editing which task, its fields, whether
 * "More" is open, and its save. One form for both, so the header button,
 * the phone's add button and a tap on a row open the same sheet.
 */
export function useTodoForm({
  createTodo,
  updateTodo,
}: {
  createTodo: ReturnType<typeof useCreateTodo>;
  updateTodo: ReturnType<typeof useUpdateTodo>;
}) {
  const t = useTranslations("todos");
  const showSaved = useShowSaved();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Todo | null>(null);
  const [fields, setFields] = useState<TodoFormFields>(EMPTY_TODO_FORM);
  const [moreOpen, setMoreOpen] = useState(false);

  const set = <K extends keyof TodoFormFields>(key: K, value: TodoFormFields[K]) =>
    setFields((prev) => ({ ...prev, [key]: value }));

  const openNew = () => {
    setEditing(null);
    setFields(EMPTY_TODO_FORM);
    setMoreOpen(false);
    setOpen(true);
  };

  const openEdit = (todo: Todo) => {
    const next = fieldsFromTodo(todo);
    setEditing(todo);
    setFields(next);
    setMoreOpen(usesMore(next));
    setOpen(true);
  };

  // Asked while a save waits for the settings PIN (todo-points-pin.tsx).
  const [pointsPin, setPointsPin] = useState<PointsPinRequest | null>(null);
  const pending = (editing ? updateTodo.isPending : createTodo.isPending) || pointsPin !== null;

  /** Saves; above the family's points limit the database refuses, and the PIN is asked for this one save. Null: not entered. */
  const write = async (send: () => Promise<Todo>, points: number): Promise<Todo | null> => {
    try {
      return await send();
    } catch (error) {
      const limit = refusedPointsLimit(error);
      if (limit === null) throw error;
      const approved = await new Promise<boolean>((answer, fail) => setPointsPin({ points, limit, answer, fail })).finally(() => setPointsPin(null));
      return approved ? send() : null;
    }
  };

  const save = async () => {
    // Enter pressed twice made two tasks: the second keypress came before the first save returned.
    if (cannotSave(fields) || pending) return;
    try {
      let saved: Todo | null | undefined;
      if (editing) {
        const changes = todoChanges(fieldsFromTodo(editing), fields);
        if (Object.keys(changes).length > 0) saved = await write(() => updateTodo.mutateAsync({ id: editing.id, ...changes }), fields.points);
      } else {
        saved = await write(() => createTodo.mutateAsync(todoPayload(fields)), fields.points);
      }
      // The PIN was not entered: the form stays as it is.
      if (saved === null) return;
      setOpen(false);
      setEditing(null);
      setFields(EMPTY_TODO_FORM);
      if (saved) showSaved(saved.id);
    } catch {
      toast.error(editing ? t("updateFailed") : t("createFailed"));
    }
  };

  return { open, setOpen, editing, fields, set, moreOpen, setMoreOpen, openNew, openEdit, save, pending, pointsPin };
}

export type TodoForm = ReturnType<typeof useTodoForm>;
