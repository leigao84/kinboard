"use client";

import { useKept } from "@/hooks/use-page-memory";
import { CheckCircle2, Circle, Calendar as CalendarIcon, Repeat, Trash2, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import type { SectionKey, TodoSections } from "@/lib/todo-due";
import type { Todo } from "@/types/database";
import type { RecurrenceType } from "./todo-options";
import { TodoRow, type TodoRowProps } from "./todo-row";
import { TYPE } from "@/components/type-scale";

export function TodosSkeleton() {
  return (
    <div className="divide-y divide-border/70" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="flex items-center gap-3 px-3 py-4">
          <Skeleton className="size-6 rounded-full" />
          <div className="flex-1 flex flex-col gap-2">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/4" />
          </div>
        </div>
      ))}
    </div>
  );
}

const SECTION_STYLE: Record<SectionKey, { icon: LucideIcon; accent: string }> = {
  overdue: { icon: CalendarIcon, accent: "text-destructive" },
  recurring: { icon: Repeat, accent: "text-info-strong" },
  today: { icon: CalendarIcon, accent: "text-month-primary" },
  upcoming: { icon: Circle, accent: "text-muted-foreground" },
  completed: { icon: CheckCircle2, accent: "text-success-strong" },
};

/**
 * The tasks in their sections -- overdue, repeating and due, today,
 * upcoming, done -- one TodoRow each. Two groups: what is for today (the
 * first three) and what comes later (the last two). They stack everywhere
 * but on the kitchen's portrait wall panel, where they stand side by side
 * as two columns with headings of their own.
 */
export function TodoList({
  sections,
  completedCount,
  deletingCompleted,
  handleDeleteCompleted,
  ...rowProps
}: {
  sections: TodoSections<Todo>;
  /** One-offs ticked off: what "Delete completed" removes. */
  completedCount: number;
  deletingCompleted: boolean;
  handleDeleteCompleted: () => Promise<void>;
} & Omit<TodoRowProps, "task" | "RECURRENCE_LABELS">) {
  const t = useTranslations("todos");
  const RECURRENCE_LABELS: Record<RecurrenceType, string> = {
    once: t("recurrence.once"),
    daily: t("recurrence.daily"),
    weekly: t("recurrence.weekly"),
    biweekly: t("recurrence.biweekly"),
    monthly: t("recurrence.monthly"),
    custom: t("recurrence.custom"),
  };
  const LABEL: Record<SectionKey, string> = {
    overdue: t("sectionOverdue"),
    recurring: t("sectionRecurringDue"),
    today: t("sectionToday"),
    upcoming: t("sectionUpcoming"),
    completed: t("sectionCompleted"),
  };
  // Each section's number is its open rows, Erledigt's its ticked-off ones
  // (chores ticked today count as done), so the header line adds up from these.
  const shown = sections.open;
  const [byPerson, setByPerson] = useKept("byPerson", true);

  const renderSection = (key: SectionKey) => {
    const tasks = sections[key];
    if (tasks.length === 0) return null;
    const { icon: Icon, accent } = SECTION_STYLE[key];
    const headingId = `todo-section-${key}`;
    return (
      <section
        key={key}
        aria-labelledby={headingId}
        data-testid={`todo-section-${key}`}
      >
        <div className={`mb-2 flex min-h-8 items-center gap-2 px-1 ${accent}`}>
          <Icon className="size-4" aria-hidden="true" />
          <h2 id={headingId} className={`${TYPE.section} text-foreground`}>{LABEL[key]}</h2>
          <span className={TYPE.count} data-testid="todo-section-count">{shown[key]}</span>
          {key === "completed" && completedCount > 0 && (
            <ConfirmDestructive
              title={t("deleteCompletedTitle")}
              description={t("deleteCompletedMessage", { count: completedCount })}
              onConfirm={() => void handleDeleteCompleted()}
            >
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto min-h-11 gap-2 text-muted-foreground hover:text-destructive"
                disabled={deletingCompleted}
              >
                <Trash2 className="size-4" aria-hidden="true" />
                {t("deleteCompletedButton", { count: completedCount })}
              </Button>
            </ConfirmDestructive>
          )}
        </div>
        <Card className="overflow-hidden p-0">
          <ul className="divide-y divide-border/40">
            {tasks.map((task) => (
              <TodoRow key={task.id} task={task} RECURRENCE_LABELS={RECURRENCE_LABELS} {...rowProps} />
            ))}
          </ul>
        </Card>
      </section>
    );
  };

  const nowKeys: SectionKey[] = ["overdue", "recurring", "today"];
  const laterKeys: SectionKey[] = ["upcoming", "completed"];
  const hasNow = nowKeys.some((k) => sections[k].length > 0);
  const hasLater = laterKeys.some((k) => sections[k].length > 0);

  const assigned = new Map<string | null, Todo[]>();
  for (const task of [...sections.overdue, ...sections.recurring, ...sections.today, ...sections.upcoming]) {
    const id = rowProps.getPersonById(rowProps.personOf(task))?.id ?? null;
    const group = assigned.get(id) ?? [];
    group.push(task);
    assigned.set(id, group);
  }

  return (
    <>
      <SegmentedControl
        className="household-switch mb-4 h-auto"
        value={byPerson ? "person" : "date"}
        onValueChange={(value) => setByPerson(value === "person")}
        aria-label={t("title")}
      >
        <SegmentedControlItem className="min-h-11" value="person" data-testid="todos-by-person">{t("byPerson")}</SegmentedControlItem>
        <SegmentedControlItem className="min-h-11" value="date" data-testid="todos-by-date">{t("byDate")}</SegmentedControlItem>
      </SegmentedControl>
      {byPerson ? (
        <div className="space-y-5">
          <div className="grid items-start gap-4 lg:grid-cols-2 wall-portrait:grid-cols-2">
            {Array.from(assigned, ([id, tasks]) => {
              const person = rowProps.getPersonById(id);
              return (
                <Card key={id ?? "unassigned"} className="min-w-0 overflow-hidden p-0">
                  <h2 className={`flex items-center gap-2 border-b px-4 py-3 ${TYPE.section}`}>
                    {person && <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: person.color }} />}
                    <span className="min-w-0 break-words">{person?.name ?? t("unassigned")}</span>
                    <span className="household-count">{tasks.length}</span>
                  </h2>
                  <ul className="divide-y divide-border/40">
                    {tasks.map(task => (
                      <TodoRow key={task.id} task={task} RECURRENCE_LABELS={RECURRENCE_LABELS} {...rowProps} />
                    ))}
                  </ul>
                </Card>
              );
            })}
          </div>
          {renderSection("completed")}
        </div>
      ) : (
        <div className="flex flex-col gap-4 wall-portrait:grid wall-portrait:grid-cols-2 wall-portrait:items-start" data-testid="todo-columns">
          {hasNow && (
            <div className="flex flex-col gap-4" data-testid="todo-column-now">
              <h2 className={`hidden px-1 wall-portrait:block ${TYPE.label}`}>{t("columnNow")}</h2>
              {nowKeys.map(renderSection)}
            </div>
          )}
          {hasLater && (
            <div className="flex flex-col gap-4" data-testid="todo-column-later">
              <h2 className={`hidden px-1 wall-portrait:block ${TYPE.label}`}>{t("columnLater")}</h2>
              {laterKeys.map(renderSection)}
            </div>
          )}
        </div>
      )}
    </>
  );
}
