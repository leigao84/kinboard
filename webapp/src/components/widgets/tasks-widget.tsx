"use client";

import { toLocalDateKey } from "@/lib/local-date";
import { Fragment, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import {
  CheckSquare,
  CheckCircle2,
  ChevronRight,
  AlertCircle,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import Link from "@/components/intent-link";
import { useTodos, useUpdateTodo, usePeople, useSetting, useToday } from "@/hooks";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { useTodoPoints } from "@/hooks/use-todo-points";
import { usePointTotals } from "@/hooks/use-point-rewards";
import { toast } from "sonner";
import type { Person, Todo } from "@/types/database";
import { WidgetStatus, WidgetCard } from "@/components/widget-card";
import { ChecklistItem } from "@/components/checklist-item";
import { isTodoOpen } from "@/lib/todo-recurrence";
import { isOverdue, widgetTasks } from "@/lib/tasks-widget-groups";
import { todayPerson } from "@/lib/todo-turns";
import { PersonAvatar } from "@/components/person-avatar";
import { DoneByPicker } from "@/components/done-by-picker";
import { asksWhoDidIt } from "@/lib/done-by";

interface TasksWidgetProps {
  maxItems?: number;
  className?: string;
}

/**
 * The open tasks the widget lists: today's first, then the upcoming ones
 * (lib/tasks-widget-groups.ts). A recurring chore ticked off today is not
 * outstanding, even though its row stays `completed: false` so it can come
 * round again. Shared by the Home card and Home's tasks box.
 */
export function openWidgetTasks(todos: Todo[] | null | undefined, todayStr: string) {
  if (!todos) return [];
  return widgetTasks(todos.filter((t) => isTodoOpen(t)), todayStr);
}

/**
 * Ticking a task off from Home, in one tap: a recurring task records the
 * day, a one-off is completed. A task worth points asks "Who did it?" first
 * (lib/done-by.ts) and waits for the answer; `picker` is that dialog, to be
 * rendered once beside the list (it opens over the page, not in the card).
 */
export function useTaskTick(people: Person[] | null | undefined, todayStr: string) {
  const t = useTranslations("tasksWidget");
  const updateTodo = useUpdateTodo();
  const [pickingFor, setPickingFor] = useState<Todo | null>(null);

  // Ticked on the screen at once, before the server has answered.
  const [ticking, setTicking] = useState<ReadonlySet<string>>(new Set());

  const completeTask = async (todo: Todo, doneBy: string | null) => {
    setTicking((prev) => new Set(prev).add(todo.id));
    try {
      if (todo.recurrence && todo.recurrence !== "once") {
        await updateTodo.mutateAsync({
          id: todo.id,
          last_completed: new Date().toISOString(),
          last_completed_day: toLocalDateKey(),
          ...(doneBy ? { done_by: doneBy } : {}),
        });
        toast.success(t("toastDoneRecurring"));
      } else {
        await updateTodo.mutateAsync({
          id: todo.id,
          completed: true,
          ...(doneBy ? { done_by: doneBy } : {}),
        });
        toast.success(t("toastDoneOneTime"));
      }
    } catch (err) {
      // A task taking turns cannot be ticked before its first day.
      toast.error((err as { hint?: string })?.hint === "no_open_turn" ? t("toastNoTurnOpen") : t("toastUpdateFailed"));
    } finally {
      setTicking((prev) => new Set([...prev].filter((id) => id !== todo.id)));
    }
  };

  const toggle = (todo: Todo) => {
    if (ticking.has(todo.id)) return;
    if (asksWhoDidIt(todo, people ?? [])) {
      setPickingFor(todo);
      return;
    }
    void completeTask(todo, null);
  };

  const picker = (
    <DoneByPicker
      task={pickingFor}
      people={people ?? []}
      expectedId={pickingFor ? todayPerson(pickingFor, todayStr) : null}
      onPick={(personId) => {
        const todo = pickingFor;
        setPickingFor(null);
        if (todo) void completeTask(todo, personId);
      }}
      onCancel={() => setPickingFor(null)}
    />
  );

  return { toggle, picker, isTicking: (id: string) => ticking.has(id) };
}

function TasksWidgetSkeleton() {
  const t = useTranslations("tasksWidget");
  return (
    <Card aria-label={t("loadingAria")} aria-busy="true">
      <CardContent className="flex flex-col gap-2 p-4">
        <div className="flex items-center gap-2">
          <Skeleton className="size-5 rounded" />
          <Skeleton className="h-5 w-24" />
        </div>
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-10 w-3/4 rounded-lg" />
      </CardContent>
    </Card>
  );
}

export function TasksWidget({
  maxItems = 5,
  className = "",
}: TasksWidgetProps) {
  const t = useTranslations("tasksWidget");
  const { data: todos, isLoading, isError } = useTodos();
  const { data: people } = usePeople();
  const { data: pointAwards = [] } = useTodoPoints();
  // What each child can still spend, as on the tasks page (discussion #349).
  const { totalsFor: pointTotalsFor } = usePointTotals();
  const { data: taskDisplay } = useSetting<{ large: boolean }>(SETTINGS_KEYS.taskDisplay, { large: false });
  // The day rolls over on a kiosk that stays on: what is "today", and which
  // repeating tasks have come round again, follow it.
  const today = useToday();
  const todayStr = toLocalDateKey(new Date(today));

  // Today's tasks first, then the upcoming ones (lib/tasks-widget-groups.ts).
  const openTodos = useMemo(() => {
    return openWidgetTasks(todos, todayStr);
    // isTodoOpen reads the clock, so the day is a dependency: at midnight the
    // repeating tasks done yesterday are open again.
  }, [todos, todayStr]);

  const displayTodos = openTodos.slice(0, maxItems);
  const totalOpen = openTodos.length;

  const { toggle: handleToggle, picker, isTicking } = useTaskTick(people, todayStr);

  const getPersonName = (personId: string | null) => {
    if (!personId || !people) return null;
    return people.find((p) => p.id === personId);
  };

  if (isLoading) {
    return <TasksWidgetSkeleton />;
  }

  if (isError) {
    return (
      <Card className={`accent-border-top h-full ${className}`}>
        <CardContent className="p-4">
          <p className="font-display text-lg font-semibold leading-tight mb-4">{t("title")}</p>
          <div className="flex flex-col items-center justify-center py-4 text-muted-foreground">
            <AlertCircle className="size-8 mb-2 text-destructive/40" />
            <p className="text-sm">{t("errorMessage")}</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div>
      <WidgetCard
        icon={CheckSquare}
        title={t("title")}
        headerRight={
          totalOpen > 0 ? (
            <Badge variant="neutral" className="tabular-nums">
              {t("openCount", { count: totalOpen })}
            </Badge>
          ) : undefined
        }
        className={`h-full ${className}`}
      >
        {(pointAwards.length > 0 || todos?.some((todo) => todo.points > 0)) && (
          <div className="flex flex-wrap gap-2">
            {people?.filter((person) => person.is_child).map((person) => (
              <span key={person.id} className="rounded-md bg-primary/10 px-2 py-1 text-xs text-primary">
                {person.name} · ⭐ {pointTotalsFor(person.id).balance}
              </span>
            ))}
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          {(() => {
            return displayTodos.map(({ section, todo }, i) => {
              // A rotating task is today's person's.
              const person = getPersonName(todayPerson(todo, todayStr));
              const overdue = isOverdue(todo, todayStr);
              const large = taskDisplay?.large ?? false;
              const showSection = i === 0 || displayTodos[i - 1].section !== section;
              return (
                <Fragment key={todo.id}>
                  {/* The Events widget's day label, for Today and Upcoming. */}
                  {showSection && (
                    <div className="mb-0.5 mt-2 flex items-center gap-2 first:mt-0">
                      <span className="text-kiosk-label text-2xs">{section === "today" ? t("today") : t("upcoming")}</span>
                      <div className="h-px flex-1 bg-border/40" />
                    </div>
                  )}
                  <ChecklistItem
                    checked={isTicking(todo.id)}
                    onCheckedChange={() => handleToggle(todo)}
                    // "Show larger tasks on Home" keeps its big rows; every
                    // other family gets the compact row.
                    compact={!large}
                    className={large ? "min-h-[72px] [&_label]:text-lg [&_.peer]:scale-125" : "wall-portrait:[&_label]:text-base"}
                    color={person?.color}
                    label={
                      // The whole title, wrapped: a narrow card used to cut it
                      // off with an ellipsis.
                      <span className="flex min-w-0 flex-col">
                        <span className="break-words leading-snug">
                          {todo.icon && <span className={large ? "mr-2 text-xl" : "mr-1.5 text-base"} aria-hidden="true">{todo.icon}</span>}
                          {todo.title}
                          {todo.points > 0 && <span className="ml-2 text-xs text-primary">⭐ {todo.points}</span>}
                        </span>
                        {overdue && <span className="text-2xs text-destructive-strong">{t("overdue")}</span>}
                      </span>
                    }
                    meta={
                      person ? (
                        <PersonAvatar
                          name={person.name}
                          color={person.color}
                          avatarUrl={person.avatar_url}
                          size={24}
                        />
                      ) : undefined
                    }
                  />
                </Fragment>
              );
            });
          })()}
          {displayTodos.length === 0 && (
            <WidgetStatus message={t("emptyState")} icon={CheckCircle2} />
          )}
        </div>
        {totalOpen > maxItems && (
          <Link
            href="/todos"
            className="mt-3 flex min-h-11 w-full items-center justify-center gap-1 border-t border-border/40 pt-3 text-sm text-primary transition-colors hover:text-foreground"
          >
            <span>{t("moreCount", { count: totalOpen - maxItems })}</span>
            <ChevronRight className="size-3" />
          </Link>
        )}
      </WidgetCard>
      {picker}
    </div>
  );
}

export { TasksWidgetSkeleton };
