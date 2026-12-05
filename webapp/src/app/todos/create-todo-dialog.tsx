"use client";

import {
  Plus,
  Calendar as CalendarIcon,
  Repeat,
  Repeat1,
  Repeat2,
  CalendarClock,
  CalendarDays,
  Loader2,
} from "lucide-react";
import { format } from "date-fns";
import { useTranslations } from "next-intl";
import type { Person } from "@/types/database";
import { TodoDecorationFields, TodoEventsField } from "@/components/todo-decoration-fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { useDateFnsLocale } from "@/hooks/use-intl-locale";
import type { useCreateTodo } from "@/hooks";
import { WeekdayPicker } from "@/components/weekday-picker";
import { TodoTurnFields } from "@/components/todo-turn-fields";
import { keepsSchedule } from "@/lib/todo-turns";
import type { Priority, RecurrenceType } from "./todo-options";
import type { CreateTodoForm } from "./use-create-todo-form";

/** The header's "New task" button and the dialog it opens. */
export function CreateTodoDialog({
  form,
  people,
  createTodo,
}: {
  form: CreateTodoForm;
  people: Person[] | undefined;
  createTodo: ReturnType<typeof useCreateTodo>;
}) {
  const t = useTranslations("todos");
  const dateLocale = useDateFnsLocale();
  const {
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
  } = form;

  return (
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
      <DialogTrigger asChild>
        <Button size="sm" className="hidden sm:inline-flex gap-2">
          <Plus className="size-4" />
          {t("newButton")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("createDialogTitle")}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4 pt-4">
          <div className="flex flex-col gap-2">
            <Label>{t("fieldTitle")}</Label>
            <Input
              placeholder={t("titlePlaceholder")}
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleAddTask();
              }}
              autoFocus
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-2">
              <Label>{t("fieldAssignTo")}</Label>
              {newTaskTurns !== null && newTaskRecurrence !== "once" ? (
                <p className="text-sm text-muted-foreground py-2">{t("assignTurnsNote")}</p>
              ) : (
                <Select value={newTaskPerson} onValueChange={setNewTaskPerson}>
                  <SelectTrigger>
                    <SelectValue placeholder={t("fieldOptional")} />
                  </SelectTrigger>
                  <SelectContent>
                    {(people || []).map((person) => (
                      <SelectItem key={person.id} value={person.id}>
                        <div className="flex items-center gap-2">
                          <div
                            className="size-3 rounded-full"
                            style={{ backgroundColor: person.color }}
                          />
                          {person.name}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <Label>{t("fieldPriority")}</Label>
              <Select
                value={newTaskPriority}
                onValueChange={(v) =>
                  setNewTaskPriority(v as Priority)
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">
                    <div className="flex items-center gap-2">
                      <div className="size-2 rounded-full bg-priority-low" />
                      {t("priority.low")}
                    </div>
                  </SelectItem>
                  <SelectItem value="medium">
                    <div className="flex items-center gap-2">
                      <div className="size-2 rounded-full bg-priority-medium" />
                      {t("priority.medium")}
                    </div>
                  </SelectItem>
                  <SelectItem value="high">
                    <div className="flex items-center gap-2">
                      <div className="size-2 rounded-full bg-priority-high" />
                      {t("priority.high")}
                    </div>
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className={`flex flex-col gap-2 ${newTaskRecurrence === "custom" ? "sm:col-span-2" : ""}`}>
              <Label>{t("fieldRecurrence")}</Label>
              <Select
                value={newTaskRecurrence || "once"}
                onValueChange={(v) => setNewTaskRecurrence(v as RecurrenceType)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="once">
                    <div className="flex items-center gap-2">{t("recurrence.once")}</div>
                  </SelectItem>
                  <SelectItem value="daily">
                    <div className="flex items-center gap-2">
                      <Repeat className="size-4 text-muted-foreground" /> {t("recurrence.daily")}
                    </div>
                  </SelectItem>
                  <SelectItem value="weekly">
                    <div className="flex items-center gap-2">
                      <Repeat1 className="size-4 text-muted-foreground" /> {t("recurrence.weekly")}
                    </div>
                  </SelectItem>
                  <SelectItem value="biweekly">
                    <div className="flex items-center gap-2">
                      <Repeat2 className="size-4 text-muted-foreground" /> {t("recurrence.biweekly")}
                    </div>
                  </SelectItem>
                  <SelectItem value="monthly">
                    <div className="flex items-center gap-2">
                      <CalendarClock className="size-4 text-muted-foreground" /> {t("recurrence.monthly")}
                    </div>
                  </SelectItem>
                  <SelectItem value="custom">
                    <div className="flex items-center gap-2">
                      <CalendarDays className="size-4 text-muted-foreground" /> {t("recurrence.custom")}
                    </div>
                  </SelectItem>
                </SelectContent>
              </Select>
              {newTaskRecurrence === "custom" && (
                <WeekdayPicker value={newTaskDays} onChange={setNewTaskDays} />
              )}
            </div>

            <div className="flex flex-col gap-2">
              <Label>{keepsSchedule({ recurrence: newTaskRecurrence === "custom" ? "days:MO" : newTaskRecurrence, rotation_person_ids: newTaskTurns, track_completion: newTaskTrack }) ? t("fieldStart") : t("fieldDueDate")}</Label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className="w-full justify-start text-left font-normal"
                  >
                    <CalendarIcon className="mr-2 size-4" />
                    {newTaskDueDate
                      ? format(newTaskDueDate, "PPP", { locale: dateLocale })
                      : t("fieldOptional")}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={newTaskDueDate}
                    onSelect={setNewTaskDueDate}
                    initialFocus
                  />
                </PopoverContent>
              </Popover>
            </div>
          </div>

          {newTaskRecurrence !== "once" && (
            <TodoTurnFields people={people ?? []} turns={newTaskTurns} onTurnsChange={setNewTaskTurns} track={newTaskTrack} onTrackChange={setNewTaskTrack} />
          )}

          <TodoDecorationFields icon={newTaskIcon} points={newTaskPoints} onIconChange={setNewTaskIcon} onPointsChange={setNewTaskPoints} />

          <TodoEventsField checked={newTaskInEvents} onCheckedChange={setNewTaskInEvents} />

          <Button
            className="w-full"
            onClick={handleAddTask}
            // Take turns ticked with nobody picked would quietly save a plain task.
            disabled={!newTaskTitle.trim() || createTodo.isPending || (newTaskRecurrence === "custom" && newTaskDays.length === 0) || (newTaskRecurrence !== "once" && newTaskTurns?.length === 0)}
          >
            {createTodo.isPending ? (
              <>
                <Loader2 className="size-4 mr-2 animate-spin" />
                {t("creating")}
              </>
            ) : (
              t("createAction")
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
