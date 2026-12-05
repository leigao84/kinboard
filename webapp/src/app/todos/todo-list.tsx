"use client";

import { motion, AnimatePresence } from "framer-motion";
import {
  CheckCircle2,
  Circle,
  Calendar as CalendarIcon,
  Repeat,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { isRecurringTaskDue } from "@/lib/todo-recurrence";
import type { Todo } from "@/types/database";
import type { RecurrenceType } from "./todo-options";
import { TodoRow, type TodoRowProps } from "./todo-row";

export function TodosSkeleton() {
  return (
    <div className="flex flex-col gap-2 p-4">
      {[1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="flex items-center gap-3 p-4 rounded-xl bg-white/5">
          <Skeleton className="size-6 rounded-full" />
          <Skeleton className="size-2 rounded-full" />
          <div className="flex-1 flex flex-col gap-2">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/4" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * The tasks in their sections -- overdue, repeating and due, today,
 * upcoming, done -- one TodoRow each. What a row needs to act on its task
 * comes in here and is handed down unchanged.
 */
export function TodoList({
  sortedTasks,
  timeZone,
  getEffectiveDueDate,
  weekdaysLabel,
  ...rowProps
}: {
  sortedTasks: Todo[];
} & Omit<TodoRowProps, "task" | "itemIndex" | "now" | "RECURRENCE_LABELS">) {
  const t = useTranslations("todos");
const RECURRENCE_LABELS: Record<RecurrenceType, string> = {
  once: t("recurrence.once"),
  daily: t("recurrence.daily"),
  weekly: t("recurrence.weekly"),
  biweekly: t("recurrence.biweekly"),
  monthly: t("recurrence.monthly"),
  custom: t("recurrence.custom"),
};

  return (
    <AnimatePresence mode="popLayout">
      {/* Group tasks into sections */}
      {(() => {
        const now = new Date();
        const todayStr = now.toDateString();

        const overdueTasks = sortedTasks.filter((t) => {
          if (t.completed) return false;
          const ed = getEffectiveDueDate(t);
          return ed && ed < now && ed.toDateString() !== todayStr;
        });

        const recurringDueTasks = sortedTasks.filter((t) => {
          if (t.completed) return false;
          if (overdueTasks.includes(t)) return false;
          return isRecurringTaskDue(t, new Date(), timeZone);
        });

        const dueTodayTasks = sortedTasks.filter((t) => {
          if (t.completed) return false;
          if (overdueTasks.includes(t)) return false;
          if (recurringDueTasks.includes(t)) return false;
          const ed = getEffectiveDueDate(t);
          return ed && ed.toDateString() === todayStr;
        });

        const upcomingTasks = sortedTasks.filter((t) => {
          if (t.completed) return false;
          if (overdueTasks.includes(t)) return false;
          if (recurringDueTasks.includes(t)) return false;
          if (dueTodayTasks.includes(t)) return false;
          return true;
        });

        const completedTasks = sortedTasks.filter((t) => t.completed);

        type TaskSection = {
          key: string;
          label: string;
          icon: LucideIcon;
          tasks: typeof sortedTasks;
          accentClass: string;
          borderClass: string;
        };

        const sections: TaskSection[] = [
          { key: "overdue", label: t("sectionOverdue"), icon: CalendarIcon, tasks: overdueTasks, accentClass: "text-destructive", borderClass: "border-l-destructive" },
          { key: "recurring", label: t("sectionRecurringDue"), icon: Repeat, tasks: recurringDueTasks, accentClass: "text-info-strong", borderClass: "border-l-info" },
          { key: "today", label: t("sectionToday"), icon: CalendarIcon, tasks: dueTodayTasks, accentClass: "text-month-primary", borderClass: "border-l-month-primary" },
          { key: "upcoming", label: t("sectionUpcoming"), icon: Circle, tasks: upcomingTasks, accentClass: "text-muted-foreground", borderClass: "border-l-muted-foreground/30" },
          { key: "completed", label: t("sectionCompleted"), icon: CheckCircle2, tasks: completedTasks, accentClass: "text-success", borderClass: "border-l-success/30" },
        ].filter((s) => s.tasks.length > 0);

        let globalIndex = 0;

        return (
          <div className="flex flex-col gap-4">
            {sections.map((section, sIndex) => (
              <motion.div
                key={section.key}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1 + sIndex * 0.05 }}
              >
                {/* Section header */}
                <div className={`flex items-center gap-2 mb-2 px-1 ${section.accentClass}`}>
                  <section.icon className="size-4" />
                  <span className="text-kiosk-label">{section.label}</span>
                  <span className="text-xs opacity-60">({section.tasks.length})</span>
                </div>

                <Card className={`p-1.5 border-l-2 ${section.borderClass}`}>
                  <div className="flex flex-col gap-0.5">
                    {section.tasks.map((task) => {
                      const itemIndex = globalIndex++;

                      return (
                        <TodoRow
                          key={task.id}
                          task={task}
                          itemIndex={itemIndex}
                          now={now}
                          timeZone={timeZone}
                          getEffectiveDueDate={getEffectiveDueDate}
                          RECURRENCE_LABELS={RECURRENCE_LABELS}
                          weekdaysLabel={weekdaysLabel}
                          {...rowProps}
                        />
                      );
                    })}
                  </div>
                </Card>
              </motion.div>
            ))}
          </div>
        );
      })()}
    </AnimatePresence>
  );
}
