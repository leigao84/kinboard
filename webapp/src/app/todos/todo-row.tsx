"use client";

import { motion } from "framer-motion";
import {
  CheckCircle2,
  Circle,
  Trash2,
  Calendar as CalendarIcon,
  Repeat,
  Repeat2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import type { useDeleteTodo, useUpdateTodo } from "@/hooks";
import type { useTodoHistory } from "@/hooks/use-todo-history";
import { isRecurringTaskDue, recurrenceWeekdays } from "@/lib/todo-recurrence";
import { TurnStrip } from "@/components/todo-turn-fields";
import { currentDay, isScheduled, isTurnOpen, recentDays } from "@/lib/todo-turns";
import type { Person, Todo } from "@/types/database";
import { formatDay } from "@/lib/format-day";
import { pressable } from "@/lib/pressable";
import { RECURRENCE_ICON_MAP, type Priority, type RecurrenceType } from "./todo-options";

export type TodoRowProps = {
  task: Todo;
  /** The row's place in the whole list, for its entrance delay. */
  itemIndex: number;
  /** The moment the list was drawn: what "overdue" is measured against. */
  now: Date;
  people: Person[] | undefined;
  todayKey: string;
  timeZone: string | undefined;
  todoHistory: ReturnType<typeof useTodoHistory>["data"];
  getPersonById: (id: string | null) => Person | undefined;
  personOf: (task: Todo) => string | null;
  getEffectiveDueDate: (todo: Todo) => Date | null;
  handleToggleTask: (task: Todo) => void;
  openEditDialog: (todo: Todo) => void;
  handleDeleteTask: (id: string) => Promise<void>;
  updateTodo: ReturnType<typeof useUpdateTodo>;
  deleteTodo: ReturnType<typeof useDeleteTodo>;
  RECURRENCE_LABELS: Record<RecurrenceType, string>;
  weekdaysLabel: (days: readonly number[]) => string;
};

/** One task in the list: its tick, what it is and when, and its delete button. */
export function TodoRow({
  task,
  itemIndex,
  now,
  people,
  todayKey,
  timeZone,
  todoHistory,
  getPersonById,
  personOf,
  getEffectiveDueDate,
  handleToggleTask,
  openEditDialog,
  handleDeleteTask,
  updateTodo,
  deleteTodo,
  RECURRENCE_LABELS,
  weekdaysLabel,
}: TodoRowProps) {
  const t = useTranslations("todos");
  const intlLocale = useIntlLocale();
  const person = getPersonById(personOf(task));
  const strip = recentDays(task, todayKey, todoHistory?.get(task.id));
  const turnDone = isScheduled(task) && currentDay(task, todayKey) !== null && !isTurnOpen(task, todayKey);
  const effectiveDue = getEffectiveDueDate(task);
  const isOverdue = effectiveDue && !task.completed && effectiveDue < now;
  const isRecurring = task.recurrence && task.recurrence !== "once";
  const isDue = isRecurringTaskDue(task, new Date(), timeZone);
  // Plain repeating, not come round yet: a tick counts as done, and its
  // points come once per repeat (migrations/117_todo_plain_tick.sql).
  const notDue = Boolean(isRecurring) && !isScheduled(task) && !isDue;
  const priority = (task.priority as Priority) || "medium";

  return (
    <motion.div
      key={task.id}
      layout
      initial={{ opacity: 0, x: -20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 20, scale: 0.95 }}
      transition={{ delay: itemIndex * 0.02 }}
      className={`group flex items-center gap-3 p-3.5 sm:p-4 rounded-xl transition-all hover:bg-white/5 overflow-hidden border-l-2 ${
        task.completed ? "opacity-50 border-l-success/30" :
        priority === "high" ? "border-l-priority-high" :
        priority === "medium" ? "border-l-priority-medium" :
        "border-l-priority-low"
      } ${isRecurring && isDue ? "ring-1 ring-month-primary/30 bg-month-primary/5" : ""}`}
    >
      {/* Checkbox / Complete button */}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            onClick={() => handleToggleTask(task)}
            className="shrink-0 -m-2.5 p-2.5 rounded-full"
            disabled={updateTodo.isPending}
            aria-label={task.completed || turnDone ? t("toggleAriaIncomplete", { title: task.title }) : t("toggleAriaComplete", { title: task.title })}
          >
            {task.completed || turnDone ? (
              <CheckCircle2 className="size-6 text-success" />
            ) : isRecurring ? (
              <Repeat className={`size-6 ${isDue ? "text-month-primary" : "text-muted-foreground"} hover:text-foreground transition-colors`} />
            ) : (
              <Circle className="size-6 text-muted-foreground hover:text-foreground transition-colors" />
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent>
          {turnDone ? t("toggleTooltipUndo") : notDue ? t("toggleTooltipNotDue") : isRecurring ? t("toggleTooltipRecurring") : t("toggleTooltip")}
        </TooltipContent>
      </Tooltip>

      {/* Priority indicator - visible on mobile since border-l may be subtle */}
      {priority === "high" && !task.completed && (
        <Tooltip>
          <TooltipTrigger asChild>
            <div className="size-2 rounded-full shrink-0 bg-priority-high animate-pulse" />
          </TooltipTrigger>
          <TooltipContent>
            {t("highPriorityTooltip")}
          </TooltipContent>
        </Tooltip>
      )}

      {/* Content - clickable for editing */}
      <div
        className="flex-1 min-w-0 cursor-pointer"
        {...pressable(() => openEditDialog(task))}
      >
        <div className="flex items-center gap-2 min-w-0">
          {task.icon && <span className="shrink-0 text-xl" aria-hidden="true">{task.icon}</span>}
          <p
            className={`font-medium truncate ${
              task.completed
                ? "line-through text-muted-foreground"
                : ""
            }`}
          >
            {task.title}
          </p>
          {task.points > 0 && <span className="shrink-0 text-xs text-primary">⭐ {task.points}</span>}
          {isRecurring && task.recurrence && (() => {
            const pickedDays = recurrenceWeekdays(task.recurrence);
            const RecurrenceIcon = RECURRENCE_ICON_MAP[pickedDays ? "custom" : (task.recurrence as RecurrenceType)];
            if (!RecurrenceIcon) return null;
            return (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="shrink-0">
                    <RecurrenceIcon className="size-3.5 text-muted-foreground" />
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  {pickedDays ? weekdaysLabel(pickedDays) : RECURRENCE_LABELS[task.recurrence as RecurrenceType]}
                </TooltipContent>
              </Tooltip>
            );
          })()}
        </div>
        <div className="flex items-center gap-2 mt-1 flex-wrap min-w-0">
          {person && (
            <Badge
              variant="outline"
              className="text-xs"
              style={{
                borderColor: person.color,
                color: person.color,
              }}
            >
              {person.name}
            </Badge>
          )}
          {(task.rotation_person_ids?.length ?? 0) > 1 && (
            <span className="flex items-center gap-0.5" title={t("turnsBetween", { names: (task.rotation_person_ids ?? []).map((id) => getPersonById(id)?.name).filter(Boolean).join(", ") })}>
              <Repeat2 className="size-3 text-muted-foreground" aria-hidden="true" />
              {(task.rotation_person_ids ?? []).map((id) => (
                <span key={id} className="size-2 rounded-full" style={{ backgroundColor: getPersonById(id)?.color }} />
              ))}
              <span className="sr-only">{t("turnsBetween", { names: (task.rotation_person_ids ?? []).map((id) => getPersonById(id)?.name).filter(Boolean).join(", ") })}</span>
            </span>
          )}
          <TurnStrip days={strip} people={people ?? []} />
          {effectiveDue && (() => {
            const today = new Date();
            const dueDate = new Date(effectiveDue);
            const diffDays = Math.ceil((dueDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
            const isToday = dueDate.toDateString() === today.toDateString();
            const isTomorrow = diffDays === 1 || (diffDays === 0 && dueDate.getDate() !== today.getDate());

            let label: string;
            let colorClass: string;
            if (isOverdue) {
              const overdueDays = Math.abs(diffDays);
              label = t("overdueByDays", { count: overdueDays });
              colorClass = "text-destructive";
            } else if (isToday) {
              label = t("dueToday");
              colorClass = "text-month-primary";
            } else if (isTomorrow) {
              label = t("dueTomorrow");
              colorClass = "text-month-primary";
            } else if (diffDays <= 7) {
              label = t("dueInDays", { count: diffDays });
              colorClass = "text-muted-foreground";
            } else {
              label = formatDay(effectiveDue, intlLocale, "dayMonth");
              colorClass = "text-muted-foreground";
            }

            return (
              <span className={`text-xs flex items-center gap-1 ${colorClass}`}>
                <CalendarIcon className="size-3" />
                {label}
              </span>
            );
          })()}
          {isRecurring && task.last_completed && (
            <span className="text-xs text-muted-foreground">
              {(() => {
                const date = formatDay(new Date(task.last_completed), intlLocale, "dayMonth");
                const by = task.last_completed_by
                  ? people?.find((p) => p.id === task.last_completed_by)?.name
                  : undefined;
                return by ? t("lastDoneBy", { date, name: by }) : t("lastDone", { date });
              })()}
            </span>
          )}
        </div>
      </div>

      {/* Delete button */}
      <Button
        variant="ghost"
        size="icon"
        className="text-destructive hover:text-destructive shrink-0"
        onClick={() => handleDeleteTask(task.id)}
        disabled={deleteTodo.isPending}
        aria-label={t("deleteAria", { title: task.title })}
      >
        <Trash2 className="size-4" />
      </Button>
    </motion.div>
  );
}
