import { useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useShowSaved } from "@/hooks/use-show-saved";
import type { useCreateTodo, useUpdateTodo } from "@/hooks";
import type { Todo } from "@/types/database";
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

  const pending = editing ? updateTodo.isPending : createTodo.isPending;

  const save = async () => {
    // Enter pressed twice made two tasks: the second keypress came before the first save returned.
    if (cannotSave(fields) || pending) return;
    try {
      let saved: string | undefined;
      if (editing) {
        const changes = todoChanges(fieldsFromTodo(editing), fields);
        if (Object.keys(changes).length > 0) saved = (await updateTodo.mutateAsync({ id: editing.id, ...changes })).id;
      } else {
        saved = (await createTodo.mutateAsync(todoPayload(fields))).id;
      }
      setOpen(false);
      setEditing(null);
      setFields(EMPTY_TODO_FORM);
      if (saved) showSaved(saved);
    } catch {
      toast.error(editing ? t("updateFailed") : t("createFailed"));
    }
  };

  return { open, setOpen, editing, fields, set, moreOpen, setMoreOpen, openNew, openEdit, save, pending };
}

export type TodoForm = ReturnType<typeof useTodoForm>;
