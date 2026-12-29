"use client";

import { useState } from "react";
import { ListPlus, Plus, Filter } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useTodoPoints } from "@/hooks/use-todo-points";
import { usePointTotals } from "@/hooks/use-point-rewards";
import { useCreatures } from "@/hooks/use-creatures";
import { useFamilyTimeZone } from "@/hooks/use-creature-mood";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TooltipProvider } from "@/components/ui/tooltip";
import { LoadingStatus } from "@/components/loading-status";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { ErrorState } from "@/components/error-state";
import { FAB } from "@/components/fab";
import {
  useTodos,
  useCreateTodo,
  useUpdateTodo,
  useDeleteTodo,
  usePeople,
  useKeyboardShortcuts,
  useSwipeNavigation,
} from "@/hooks";
import { dayKeyIn } from "@/lib/todo-recurrence";
import { useTodoHistory } from "@/hooks/use-todo-history";
import { dayKeyOf, dayNumber } from "@/lib/todo-turns";
import { useWeekdaysLabel } from "@/components/weekday-picker";
import { DoneByPicker } from "@/components/done-by-picker";
import { useTodoFilters } from "./use-todo-filters";
import { useTodoList } from "./use-todo-list";
import { useTodoCompletion } from "./use-todo-completion";
import { useTodoForm } from "./use-todo-form";
import { TodoFilterBar } from "./todo-filters";
import { TodoSheet } from "./todo-sheet";
import { TodoChildren } from "./todo-children";
import { TodoQuickAdd } from "./todo-quick-add";
import { TodoList, TodosSkeleton } from "./todo-list";

/*
  The tasks page. It holds the data and the state the pieces share; each
  concern lives next to it:
    use-todo-filters      the person chips (remembered here) and the menu
    use-todo-list         filtering, sorting, sections (lib/todo-due.ts)
    use-todo-completion   tick and take back, "who did it?", delete and undo
    use-todo-form         the task sheet's fields and save, new or edit
    todo-filters, todo-children, todo-quick-add, todo-list, todo-row,
    todo-sheet: what they draw.
*/
export default function TodosPage() {
  // Enable keyboard shortcuts and swipe navigation
  useKeyboardShortcuts();
  useSwipeNavigation();

  const t = useTranslations("todos");
  const weekdaysLabel = useWeekdaysLabel();

  const [quickAddTitle, setQuickAddTitle] = useState("");
  const filters = useTodoFilters();
  const { filterStatus, setFilterStatus, filterRecurrence, setFilterRecurrence } = filters;

  // Fetch data from the database
  const todosQuery = useTodos();
  const peopleQuery = usePeople();
  const { data: todos } = todosQuery;
  const { data: people } = peopleQuery;
  const { data: pointAwards = [] } = useTodoPoints();
  const { totalsFor: pointTotalsFor } = usePointTotals();
  // Each child's creature, beside their name in the points row (RFC-017 §4),
  // cheering on their own ticks (stores/creature-reactions.ts).
  const { data: creatures } = useCreatures();
  // The family's day, not this screen's: a tick writes it as
  // last_completed_day, which the points and turns in the database read in
  // the family's zone (lib/task-completion.ts).
  const timeZone = useFamilyTimeZone();
  const todayKey = dayKeyIn(new Date(), timeZone);
  const { data: todoHistory } = useTodoHistory(
    dayKeyOf(dayNumber(todayKey) - 7 * 31),
    todayKey,
    { enabled: (todos ?? []).some((task) => task.track_completion) },
  );
  const createTodo = useCreateTodo();
  const updateTodo = useUpdateTodo();
  const deleteTodo = useDeleteTodo();

  // A person remembered on this screen who has since left the family: everyone's.
  const filterPerson = filters.filterPerson === "all" || (people ?? []).some((p) => p.id === filters.filterPerson)
    ? filters.filterPerson
    : "all";

  const form = useTodoForm({ createTodo, updateTodo });
  const { pickingFor, setPickingFor, handleToggleTask, toggleTask, isPending, tickedTo, handleDeleteTask, handleDeleteCompleted, deletingCompleted } =
    useTodoCompletion({ todos, people, todayKey, timeZone, updateTodo, deleteTodo });
  const { getPersonById, personOf, dueKeyOf, sortedTasks, sections, completedCount } =
    useTodoList({ todos, people, todayKey, timeZone, filterPerson, filterStatus, filterRecurrence });

  // A failed load shows once the first retry has failed too (about a second
  // in), with Retry; the query keeps retrying behind it. One failure alone
  // is often a wall panel waking up, and the retry fixes it before anyone
  // sees an error. It used to show a skeleton for ~15 s of retries, under a
  // header that said "0 offen … 0 %" as if the list were empty.
  const LOAD_GRACE_FAILURES = 2;
  const failed = (todosQuery.failureCount >= LOAD_GRACE_FAILURES && !todos)
    || (peopleQuery.failureCount >= LOAD_GRACE_FAILURES && !people);
  const isLoading = !failed && (todosQuery.isLoading || peopleQuery.isLoading);
  const ready = !failed && !isLoading;
  const filtered = filterPerson !== "all" || filterStatus !== "all" || filterRecurrence !== "all";
  const showEmptyAction = ready && !filtered && sortedTasks.length === 0;

  const handleRetry = () => {
    if (!todos) void todosQuery.refetch();
    if (!people) void peopleQuery.refetch();
  };

  const handleQuickAdd = async () => {
    if (!quickAddTitle.trim() || createTodo.isPending) return;
    try {
      await createTodo.mutateAsync({
        title: quickAddTitle.trim(),
        person_id: null,
        due_date: null,
        priority: "medium",
        recurrence: "once",
      });
      setQuickAddTitle("");
    } catch {
      toast.error(t("createFailed"));
    }
  };

  const { counts } = sections;

  return (
    <TooltipProvider>
      <main id="main-content" className="min-h-page relative overflow-hidden">
        {/* Background */}
        <div className="fixed inset-0 bg-gradient-to-b from-background via-background to-month-primary/5 pointer-events-none" />

        <div className="relative z-10 p-4 pb-24 sm:pb-8 md:p-8 max-w-6xl mx-auto safe-area-inset overflow-x-hidden">
          <PageHeader
            icon={ListPlus}
            title={t("title")}
            // One line, the sections' own numbers. Nothing while loading:
            // there is nothing to count yet, and "0" would be a claim.
            subtitle={ready && (todos ?? []).length > 0 ? (
              <span data-testid="todo-summary">
                {t("summary", { today: counts.today, overdue: counts.overdue, done: counts.done })}
              </span>
            ) : undefined}
            backHref="/"
            className="mb-6"
            actions={!showEmptyAction && (
              <Button size="sm" className="hidden min-h-11 gap-2 sm:inline-flex" onClick={form.openNew}>
                <Plus className="size-4" aria-hidden="true" />
                {t("newButton")}
              </Button>
            )}
          />

          <TodoChildren
            people={people}
            todos={todos}
            pointAwards={pointAwards}
            creatures={creatures}
            pointTotalsFor={pointTotalsFor}
          />

          {ready && (todos ?? []).length > 0 && (people ?? []).length > 0 && (
            <TodoFilterBar filters={filters} people={people} filterPerson={filterPerson} />
          )}

          {/* Quick Add Input */}
          {ready && (
            <TodoQuickAdd
              quickAddTitle={quickAddTitle}
              setQuickAddTitle={setQuickAddTitle}
              handleQuickAdd={handleQuickAdd}
              createTodo={createTodo}
            />
          )}

          {/* Tasks List */}
          {failed ? (
            <div>
              <Card className="p-2">
                <ErrorState
                  onRetry={handleRetry}
                  message={t("errorMessage")}
                />
              </Card>
            </div>
          ) : isLoading ? (
            <div>
              <Card className="p-2">
                <LoadingStatus />
                <TodosSkeleton />
              </Card>
            </div>
          ) : sortedTasks.length === 0 ? (
            <div>
              {filtered ? (
                <EmptyState
                  icon={Filter}
                  title={t("emptyFilteredTitle")}
                  description={t("emptyFilteredDescription")}
                  onReset={() => {
                    filters.setFilterPerson("all");
                    setFilterStatus("all");
                    setFilterRecurrence("all");
                  }}
                />
              ) : (
                // No tasks at all: a family that has not made one yet. It
                // said "Alles erledigt!" and pointed at a "+ Button oben" that
                // sits bottom right on a phone.
                <EmptyState
                  icon={ListPlus}
                  title={t("emptyNewTitle")}
                  description={t("emptyNewDescription")}
                  action={{ label: t("newButton"), onClick: form.openNew }}
                />
              )}
            </div>
          ) : (
            <TodoList
              sections={sections}
              completedCount={completedCount}
              deletingCompleted={deletingCompleted}
              handleDeleteCompleted={handleDeleteCompleted}
              now={new Date()}
              timeZone={timeZone}
              dueKeyOf={dueKeyOf}
              weekdaysLabel={weekdaysLabel}
              people={people}
              todayKey={todayKey}
              todoHistory={todoHistory}
              getPersonById={getPersonById}
              personOf={personOf}
              handleToggleTask={handleToggleTask}
              openEditDialog={form.openEdit}
              isPending={isPending}
              tickedTo={tickedTo}
            />
          )}

        </div>

        <DoneByPicker
          task={pickingFor}
          people={people ?? []}
          expectedId={pickingFor ? personOf(pickingFor) : null}
          onPick={(personId) => {
            const task = pickingFor;
            setPickingFor(null);
            if (task) void toggleTask(task, personId);
          }}
          onCancel={() => setPickingFor(null)}
        />

        <TodoSheet form={form} people={people} onDelete={(id) => void handleDeleteTask(id)} />

        {!showEmptyAction && (
          <FAB icon={Plus} onClick={form.openNew} ariaLabel={t("newButton")} className="sm:hidden" />
        )}
      </main>
    </TooltipProvider>
  );
}
