"use client";

import { motion } from "framer-motion";
import { Repeat, AlertTriangle, Clock, ListChecks } from "lucide-react";
import { useTranslations } from "next-intl";
import { isRecurringTaskDue } from "@/lib/todo-recurrence";
import type { Todo } from "@/types/database";

/** The ring beside the title: how much of the list is done. */
export function TodoProgressRing({ totalCount, doneCount }: { totalCount: number; doneCount: number }) {
  const t = useTranslations("todos");
  return (
    <div
      className="relative size-11 shrink-0"
      role="img"
      aria-label={t("progressAria", { percent: totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0, completed: doneCount, total: totalCount })}
    >
      <svg viewBox="0 0 44 44" className="size-11 -rotate-90" aria-hidden="true">
        <circle
          cx="22" cy="22" r="18"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.1"
          strokeWidth="3"
        />
        <circle
          cx="22" cy="22" r="18"
          fill="none"
          stroke="hsl(var(--month-primary))"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={`${2 * Math.PI * 18}`}
          strokeDashoffset={`${2 * Math.PI * 18 * (1 - (totalCount > 0 ? doneCount / totalCount : 0))}`}
          className="transition-all duration-700"
        />
      </svg>
      <span
        className="absolute inset-0 flex items-center justify-center text-xs font-bold text-month-primary tabular-nums"
        aria-hidden="true"
      >
        {totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0}%
      </span>
    </div>
  );
}

/** The progress bar and the four counts above the list. */
export function TodoStats({
  todos,
  totalCount,
  doneCount,
  activeCount,
  timeZone,
  getEffectiveDueDate,
}: {
  todos: Todo[] | undefined;
  totalCount: number;
  doneCount: number;
  activeCount: number;
  timeZone: string | undefined;
  getEffectiveDueDate: (todo: Todo) => Date | null;
}) {
  const t = useTranslations("todos");
  const now = new Date();
  const todayStr = now.toDateString();
  const allTodos = todos || [];
  const overdueCount = allTodos.filter((t) => {
    const ed = getEffectiveDueDate(t);
    return ed && !t.completed && ed < now && ed.toDateString() !== todayStr;
  }).length;
  const dueTodayCount = allTodos.filter((t) => {
    const ed = getEffectiveDueDate(t);
    if (!ed || t.completed) return false;
    return ed.toDateString() === todayStr;
  }).length;
  const recurringDueCount = allTodos.filter((t) => isRecurringTaskDue(t, new Date(), timeZone)).length;
  const completionPercent = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  const statCards = [
    { label: t("statOpen"), value: activeCount, icon: ListChecks, color: "text-month-primary", bg: "bg-month-primary/10", border: "border-month-primary/20" },
    { label: t("statOverdue"), value: overdueCount, icon: AlertTriangle, color: overdueCount > 0 ? "text-destructive" : "text-muted-foreground", bg: overdueCount > 0 ? "bg-destructive/10" : "bg-muted/40", border: overdueCount > 0 ? "border-destructive/20" : "border-border/20" },
    { label: t("statToday"), value: dueTodayCount, icon: Clock, color: dueTodayCount > 0 ? "text-warning-strong" : "text-muted-foreground", bg: dueTodayCount > 0 ? "bg-warning/10" : "bg-muted/40", border: dueTodayCount > 0 ? "border-warning/30" : "border-border/20" },
    { label: t("statRecurring"), value: recurringDueCount, icon: Repeat, color: recurringDueCount > 0 ? "text-info-strong" : "text-muted-foreground", bg: recurringDueCount > 0 ? "bg-info/10" : "bg-muted/40", border: recurringDueCount > 0 ? "border-info/30" : "border-border/20" },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.05 }}
      className="mb-6 space-y-3"
    >
      {/* Progress bar */}
      <div className="flex items-center gap-3 px-1">
        <div className="flex-1 h-2 rounded-full bg-white/5 overflow-hidden">
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: `${completionPercent}%` }}
            transition={{ duration: 0.8, ease: "easeOut" }}
            className="h-full rounded-full bg-gradient-to-r from-month-primary/80 to-month-primary"
          />
        </div>
        <span className="text-xs text-muted-foreground tabular-nums shrink-0">
          {t("progressDoneCount", { completed: doneCount, total: totalCount })}
        </span>
      </div>

      {/* Stat cards grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
        {statCards.map((stat, i) => (
          <motion.div
            key={stat.label}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.08 + i * 0.04 }}
            className={`rounded-xl ${stat.bg} border ${stat.border} p-3 flex items-center gap-3`}
          >
            <stat.icon className={`size-5 ${stat.color} shrink-0`} />
            <div className="min-w-0">
              <p className={`text-kiosk-primary ${stat.color}`}>{stat.value}</p>
              <p className="text-kiosk-label mt-1 truncate">{stat.label}</p>
            </div>
          </motion.div>
        ))}
      </div>
    </motion.div>
  );
}
