import { useState } from "react";
import { toast } from "sonner";
import { format } from "date-fns";
import { useTranslations } from "next-intl";
import type { useUpdateTodo } from "@/hooks";
import { recurrenceWeekdays } from "@/lib/todo-recurrence";
import type { Todo } from "@/types/database";
import { storedRecurrence, turnFields, type Priority, type RecurrenceType } from "./todo-options";

/**
 * The edit dialog's fields, filled from a task when its row is tapped, and
 * its save -- with the page's update mutation, so Save waits for a tick in
 * progress and the other way round.
 */
export function useEditTodoForm(updateTodo: ReturnType<typeof useUpdateTodo>) {
  const t = useTranslations("todos");

  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editingTodo, setEditingTodo] = useState<Todo | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editPerson, setEditPerson] = useState<string>("");
  const [editDueDate, setEditDueDate] = useState<Date | undefined>();
  const [editPriority, setEditPriority] = useState<Priority>("medium");
  const [editRecurrence, setEditRecurrence] = useState<RecurrenceType>("once");
  const [editDays, setEditDays] = useState<number[]>([]);
  const [editIcon, setEditIcon] = useState("");
  const [editPoints, setEditPoints] = useState(0);
  const [editTurns, setEditTurns] = useState<string[] | null>(null);
  const [editTrack, setEditTrack] = useState(false);
  const [editInEvents, setEditInEvents] = useState(false);

  const openEditDialog = (todo: Todo) => {
    setEditingTodo(todo);
    setEditTitle(todo.title);
    setEditPerson(todo.person_id || "");
    setEditDueDate(todo.due_date ? new Date(todo.due_date) : undefined);
    setEditPriority((todo.priority as Priority) || "medium");
    const pickedDays = recurrenceWeekdays(todo.recurrence);
    setEditRecurrence(pickedDays ? "custom" : (todo.recurrence as RecurrenceType) || "once");
    setEditDays(pickedDays ?? []);
    setEditIcon(todo.icon || "");
    setEditPoints(todo.points || 0);
    setEditTurns(todo.rotation_person_ids?.length ? todo.rotation_person_ids : null);
    setEditTrack(Boolean(todo.track_completion));
    setEditInEvents(Boolean(todo.show_in_events));
    setEditDialogOpen(true);
  };

  const handleEditTask = async () => {
    if (!editingTodo || !editTitle.trim()) return;

    try {
      await updateTodo.mutateAsync({
        id: editingTodo.id,
        title: editTitle.trim(),
        person_id: editPerson || null,
        due_date: editDueDate ? format(editDueDate, "yyyy-MM-dd") : null,
        priority: editPriority,
        recurrence: storedRecurrence(editRecurrence, editDays),
        icon: editIcon || null,
        points: editPoints,
        show_in_events: editInEvents,
        ...turnFields(editRecurrence, editTurns, editTrack),
      });

      setEditDialogOpen(false);
      setEditingTodo(null);
    } catch {
      toast.error(t("updateFailed"));
    }
  };

  return {
    editDialogOpen, setEditDialogOpen,
    editTitle, setEditTitle,
    editPerson, setEditPerson,
    editDueDate, setEditDueDate,
    editPriority, setEditPriority,
    editRecurrence, setEditRecurrence,
    editDays, setEditDays,
    editIcon, setEditIcon,
    editPoints, setEditPoints,
    editTurns, setEditTurns,
    editTrack, setEditTrack,
    editInEvents, setEditInEvents,
    openEditDialog,
    handleEditTask,
  };
}

export type EditTodoForm = ReturnType<typeof useEditTodoForm>;
