import { useState } from "react";
import { toast } from "sonner";
import { format } from "date-fns";
import { useTranslations } from "next-intl";
import type { useCreateTodo } from "@/hooks";
import { storedRecurrence, turnFields, type Priority, type RecurrenceType } from "./todo-options";

/**
 * The "New task" dialog's fields and its save. The page holds them, so
 * the header button and the phone's add button open the same form, and
 * the dialog shares the quick add's create mutation.
 */
export function useCreateTodoForm(createTodo: ReturnType<typeof useCreateTodo>) {
  const t = useTranslations("todos");

  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskPerson, setNewTaskPerson] = useState<string>("");
  const [newTaskDueDate, setNewTaskDueDate] = useState<Date | undefined>();
  const [newTaskPriority, setNewTaskPriority] = useState<Priority>("medium");
  const [newTaskRecurrence, setNewTaskRecurrence] = useState<RecurrenceType>("once");
  const [newTaskDays, setNewTaskDays] = useState<number[]>([]);
  const [newTaskIcon, setNewTaskIcon] = useState("");
  const [newTaskPoints, setNewTaskPoints] = useState(0);
  // Taking turns and tracking (#341): the rotation, or null when off.
  const [newTaskTurns, setNewTaskTurns] = useState<string[] | null>(null);
  const [newTaskTrack, setNewTaskTrack] = useState(false);
  const [newTaskInEvents, setNewTaskInEvents] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  const handleAddTask = async () => {
    // Enter pressed twice made two tasks: the second keypress came before the first save returned.
    if (!newTaskTitle.trim() || createTodo.isPending) return;

    try {
      const title = newTaskTitle.trim();
      await createTodo.mutateAsync({
        title,
        person_id: newTaskPerson || null,
        due_date: newTaskDueDate ? format(newTaskDueDate, "yyyy-MM-dd") : null,
        priority: newTaskPriority,
        recurrence: storedRecurrence(newTaskRecurrence, newTaskDays),
        icon: newTaskIcon || null,
        points: newTaskPoints,
        show_in_events: newTaskInEvents,
        ...turnFields(newTaskRecurrence, newTaskTurns, newTaskTrack),
      });

      setNewTaskTitle("");
      setNewTaskPerson("");
      setNewTaskDueDate(undefined);
      setNewTaskPriority("medium");
      setNewTaskRecurrence("once");
      setNewTaskDays([]);
      setNewTaskIcon("");
      setNewTaskPoints(0);
      setNewTaskTurns(null);
      setNewTaskTrack(false);
      setNewTaskInEvents(false);
      setDialogOpen(false);
    } catch {
      toast.error(t("createFailed"));
    }
  };

  return {
    newTaskTitle, setNewTaskTitle,
    newTaskPerson, setNewTaskPerson,
    newTaskDueDate, setNewTaskDueDate,
    newTaskPriority, setNewTaskPriority,
    newTaskRecurrence, setNewTaskRecurrence,
    newTaskDays, setNewTaskDays,
    newTaskIcon, setNewTaskIcon,
    newTaskPoints, setNewTaskPoints,
    newTaskTurns, setNewTaskTurns,
    newTaskTrack, setNewTaskTrack,
    newTaskInEvents, setNewTaskInEvents,
    dialogOpen, setDialogOpen,
    handleAddTask,
  };
}

export type CreateTodoForm = ReturnType<typeof useCreateTodoForm>;
