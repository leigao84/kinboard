"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { CheckCircle2, Plus, Filter } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useTodoPoints } from "@/hooks/use-todo-points";
import { usePointTotals } from "@/hooks/use-point-rewards";
import { useCreatures } from "@/hooks/use-creatures";
import { useFamilyTimeZone } from "@/hooks/use-creature-mood";
import { Card } from "@/components/ui/card";
import { TooltipProvider } from "@/components/ui/tooltip";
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
import { useCreateTodoForm } from "./use-create-todo-form";
import { useEditTodoForm } from "./use-edit-todo-form";
import { TodoProgressRing, TodoStats } from "./todo-stats";
import { TodoToolbar } from "./todo-toolbar";
import { CreateTodoDialog } from "./create-todo-dialog";
import { EditTodoDialog } from "./edit-todo-dialog";
import { TodoChildren } from "./todo-children";
import { TodoQuickAdd } from "./todo-quick-add";
import { TodoList, TodosSkeleton } from "./todo-list";

/*
  The tasks page. It holds the data and the state the pieces share; each
  concern lives next to it:
    use-todo-filters      the three filters
    use-todo-list         filtering, sorting, counts, next due day
    use-todo-completion   tick, "who did it?", delete and its undo
    use-create-todo-form  the New task dialog's fields and save
    use-edit-todo-form    the edit dialog's fields and save
    todo-toolbar, todo-stats, todo-children, todo-quick-add, todo-list,
    todo-row, create-todo-dialog, edit-todo-dialog: what they draw.
*/
export default function TodosPage() {
  // Enable keyboard shortcuts and swipe navigation
  useKeyboardShortcuts();
  useSwipeNavigation();

  const t = useTranslations("todos");
  const weekdaysLabel = useWeekdaysLabel();

  const [quickAddTitle, setQuickAddTitle] = useState("");
  const filters = useTodoFilters();
  const { filterPerson, setFilterPerson, filterStatus, setFilterStatus, filterRecurrence, setFilterRecurrence } = filters;

  // Fetch data from the database
  const { data: todos, isLoading: loadingTodos, error: todosError, refetch: refetchTodos } = useTodos();
  const { data: people, isLoading: loadingPeople, error: peopleError, refetch: refetchPeople } = usePeople();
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

  const createForm = useCreateTodoForm(createTodo);
  const editForm = useEditTodoForm(updateTodo);
  const { pickingFor, setPickingFor, handleToggleTask, toggleTask, handleDeleteTask, handleDeleteCompleted } =
    useTodoCompletion({ todos, people, todayKey, updateTodo, deleteTodo });
  const {
    getPersonById,
    personOf,
    getEffectiveDueDate,
    sortedTasks,
    totalCount,
    doneCount,
    completedCount,
    activeCount,
    recurringCount,
  } = useTodoList({ todos, people, todayKey, timeZone, filterPerson, filterStatus, filterRecurrence });

  const isLoading = loadingTodos || loadingPeople;
  const error = todosError || peopleError;

  const handleRetry = () => {
    if (todosError) refetchTodos();
    if (peopleError) refetchPeople();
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

  return (
    <TooltipProvider>
      <main id="main-content" className="min-h-page relative overflow-hidden">
        {/* Background */}
        <div className="fixed inset-0 bg-gradient-to-b from-background via-background to-month-primary/5 pointer-events-none" />

        <div className="relative z-10 p-4 md:p-8 max-w-6xl mx-auto safe-area-inset overflow-x-hidden">
          <PageHeader
            title={t("title")}
            subtitle={t("subtitle", { active: activeCount, recurring: recurringCount, completed: doneCount })}
            backHref="/"
            className="mb-8"
            iconSlot={<TodoProgressRing totalCount={totalCount} doneCount={doneCount} />}
            actions={
              <>
              <TodoToolbar
                filters={filters}
                people={people}
                getPersonById={getPersonById}
                completedCount={completedCount}
                deleteTodo={deleteTodo}
                handleDeleteCompleted={handleDeleteCompleted}
              />

              {/* Add Task Button */}
              <CreateTodoDialog form={createForm} people={people} createTodo={createTodo} />
              </>
            }
          />

          <TodoChildren
            people={people}
            todos={todos}
            pointAwards={pointAwards}
            creatures={creatures}
            pointTotalsFor={pointTotalsFor}
          />

          {/* Overview Stat Cards */}
          {!isLoading && !error && (todos || []).length > 0 && (
            <TodoStats
              todos={todos}
              totalCount={totalCount}
              doneCount={doneCount}
              activeCount={activeCount}
              timeZone={timeZone}
              getEffectiveDueDate={getEffectiveDueDate}
            />
          )}

          {/* Quick Add Input */}
          {!isLoading && !error && (
            <TodoQuickAdd
              quickAddTitle={quickAddTitle}
              setQuickAddTitle={setQuickAddTitle}
              handleQuickAdd={handleQuickAdd}
              createTodo={createTodo}
            />
          )}

          {/* Tasks List */}
          {error ? (
            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
              <Card className="p-2">
                <ErrorState
                  onRetry={handleRetry}
                  message={t("errorMessage")}
                />
              </Card>
            </motion.div>
          ) : isLoading ? (
            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
              <Card className="p-2">
                <TodosSkeleton />
              </Card>
            </motion.div>
          ) : sortedTasks.length === 0 ? (
            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
              <Card className="p-8">
                {filterPerson !== "all" || filterStatus !== "all" || filterRecurrence !== "all" ? (
                  <EmptyState
                    icon={Filter}
                    title={t("emptyFilteredTitle")}
                    description={t("emptyFilteredDescription")}
                    action={{
                      label: t("filterClear"),
                      onClick: () => {
                        setFilterPerson("all");
                        setFilterStatus("all");
                        setFilterRecurrence("all");
                      },
                    }}
                  />
                ) : (
                  <EmptyState
                    icon={CheckCircle2}
                    title={t("emptyAllDoneTitle")}
                    description={t("emptyAllDoneDescription")}
                  />
                )}
              </Card>
            </motion.div>
          ) : (
            <TodoList
              sortedTasks={sortedTasks}
              timeZone={timeZone}
              getEffectiveDueDate={getEffectiveDueDate}
              weekdaysLabel={weekdaysLabel}
              people={people}
              todayKey={todayKey}
              todoHistory={todoHistory}
              getPersonById={getPersonById}
              personOf={personOf}
              handleToggleTask={handleToggleTask}
              openEditDialog={editForm.openEditDialog}
              handleDeleteTask={handleDeleteTask}
              updateTodo={updateTodo}
              deleteTodo={deleteTodo}
            />
          )}

        </div>

        {/* Edit Dialog */}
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

        <EditTodoDialog form={editForm} people={people} updateTodo={updateTodo} />

        {/* Mobile add FAB — desktop uses the header button */}
        <FAB
          icon={Plus}
          onClick={() => createForm.setDialogOpen(true)}
          ariaLabel={t("newButton")}
          className="sm:hidden"
        />
      </main>
    </TooltipProvider>
  );
}
