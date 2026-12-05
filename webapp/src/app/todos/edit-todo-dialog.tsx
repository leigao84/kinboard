"use client";

import {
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
import type { useUpdateTodo } from "@/hooks";
import { WeekdayPicker } from "@/components/weekday-picker";
import { TodoTurnFields } from "@/components/todo-turn-fields";
import { keepsSchedule } from "@/lib/todo-turns";
import type { Priority, RecurrenceType } from "./todo-options";
import type { EditTodoForm } from "./use-edit-todo-form";

/** The dialog a tap on a task opens. */
export function EditTodoDialog({
  form,
  people,
  updateTodo,
}: {
  form: EditTodoForm;
  people: Person[] | undefined;
  updateTodo: ReturnType<typeof useUpdateTodo>;
}) {
  const t = useTranslations("todos");
  const tCommon = useTranslations("common");
  const dateLocale = useDateFnsLocale();
  const {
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
    handleEditTask,
  } = form;

  return (
    <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("editDialogTitle")}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4 pt-4">
          <div className="flex flex-col gap-2">
            <Label>{t("fieldTitle")}</Label>
            <Input
              placeholder={t("titlePlaceholder")}
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleEditTask();
              }}
              autoFocus
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-2">
              <Label>{t("fieldAssignTo")}</Label>
              {editTurns !== null && editRecurrence !== "once" ? (
                <p className="text-sm text-muted-foreground py-2">{t("assignTurnsNote")}</p>
              ) : (
                <Select value={editPerson} onValueChange={setEditPerson}>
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
                value={editPriority}
                onValueChange={(v) => setEditPriority(v as Priority)}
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
            <div className={`flex flex-col gap-2 ${editRecurrence === "custom" ? "sm:col-span-2" : ""}`}>
              <Label>{t("fieldRecurrence")}</Label>
              <Select
                value={editRecurrence || "once"}
                onValueChange={(v) => setEditRecurrence(v as RecurrenceType)}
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
              {editRecurrence === "custom" && (
                <WeekdayPicker value={editDays} onChange={setEditDays} />
              )}
            </div>

            <div className="flex flex-col gap-2">
              <Label>{keepsSchedule({ recurrence: editRecurrence === "custom" ? "days:MO" : editRecurrence, rotation_person_ids: editTurns, track_completion: editTrack }) ? t("fieldStart") : t("fieldDueDate")}</Label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className="w-full justify-start text-left font-normal"
                  >
                    <CalendarIcon className="mr-2 size-4" />
                    {editDueDate
                      ? format(editDueDate, "PPP", { locale: dateLocale })
                      : t("fieldOptional")}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={editDueDate}
                    onSelect={setEditDueDate}
                    initialFocus
                  />
                </PopoverContent>
              </Popover>
            </div>
          </div>

          {editRecurrence !== "once" && (
            <TodoTurnFields people={people ?? []} turns={editTurns} onTurnsChange={setEditTurns} track={editTrack} onTrackChange={setEditTrack} />
          )}

          <TodoDecorationFields icon={editIcon} points={editPoints} onIconChange={setEditIcon} onPointsChange={setEditPoints} />

          <TodoEventsField checked={editInEvents} onCheckedChange={setEditInEvents} />

          <Button
            className="w-full"
            onClick={handleEditTask}
            disabled={!editTitle.trim() || updateTodo.isPending || (editRecurrence === "custom" && editDays.length === 0) || (editRecurrence !== "once" && editTurns?.length === 0)}
          >
            {updateTodo.isPending ? (
              <>
                <Loader2 className="size-4 mr-2 animate-spin" />
                {t("saving")}
              </>
            ) : (
              tCommon("save")
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
