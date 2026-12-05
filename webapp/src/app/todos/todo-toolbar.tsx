"use client";

import { Trash2, X, User, Filter, Repeat } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import type { useDeleteTodo } from "@/hooks";
import type { Person } from "@/types/database";
import type { TodoFilters } from "./use-todo-filters";

/** The header's filters and "Delete done"; the "New task" button follows it. */
export function TodoToolbar({
  filters,
  people,
  getPersonById,
  completedCount,
  deleteTodo,
  handleDeleteCompleted,
}: {
  filters: TodoFilters;
  people: Person[] | undefined;
  getPersonById: (id: string | null) => Person | undefined;
  completedCount: number;
  deleteTodo: ReturnType<typeof useDeleteTodo>;
  handleDeleteCompleted: () => Promise<void>;
}) {
  const t = useTranslations("todos");
  const {
    filterPerson, setFilterPerson,
    filterStatus, setFilterStatus,
    filterRecurrence, setFilterRecurrence,
  } = filters;

  return (
    <>
    {/* Clear filters button */}
    {(filterPerson !== "all" || filterStatus !== "all" || filterRecurrence !== "all") && (
      <Button
        variant="ghost"
        size="sm"
        className="gap-1.5 text-month-primary hover:text-month-primary"
        onClick={() => {
          setFilterPerson("all");
          setFilterStatus("all");
          setFilterRecurrence("all");
        }}
      >
        <X className="size-3.5" />
        {t("filterClear")}
      </Button>
    )}

    {/* Filter by Person */}
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={filterPerson !== "all" ? "default" : "outline"} size="sm" className="gap-2">
          <User className="size-4" />
          {filterPerson === "all"
            ? t("filterAll")
            : getPersonById(filterPerson)?.name || t("filterAll")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t("filterByPerson")}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setFilterPerson("all")}>
          {t("filterAll")}
        </DropdownMenuItem>
        {(people || []).map((person) => (
          <DropdownMenuItem
            key={person.id}
            onClick={() => setFilterPerson(person.id)}
          >
            <div
              className="size-3 rounded-full mr-2"
              style={{ backgroundColor: person.color }}
            />
            {person.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>

    {/* Filter by Status */}
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={filterStatus !== "all" ? "default" : "outline"} size="sm" className="gap-2">
          <Filter className="size-4" />
          {filterStatus === "all"
            ? t("filterAll")
            : filterStatus === "active"
            ? t("filterStatusOpen")
            : t("filterStatusDone")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t("filterStatus")}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setFilterStatus("all")}>
          {t("filterAll")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setFilterStatus("active")}>
          {t("filterStatusOpen")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setFilterStatus("completed")}>
          {t("filterStatusDone")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>

    {/* Filter by Recurrence */}
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={filterRecurrence !== "all" ? "default" : "outline"} size="sm" className="gap-2">
          <Repeat className="size-4" />
          {filterRecurrence === "all"
            ? t("filterAll")
            : filterRecurrence === "recurring"
            ? t("filterRecurring")
            : t("filterOnce")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t("filterRecurrence")}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setFilterRecurrence("all")}>
          {t("filterAll")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setFilterRecurrence("recurring")}>
          {t("filterRecurring")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setFilterRecurrence("once")}>
          {t("filterOnce")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>

    {/* Delete Completed Button */}
    {completedCount > 0 && (
      <ConfirmDestructive
        title={t("deleteCompletedTitle")}
        description={t("deleteCompletedMessage", { count: completedCount })}
        onConfirm={() => void handleDeleteCompleted()}
      >
        <Button
          variant="outline"
          size="sm"
          className="gap-2 text-destructive hover:text-destructive"
          disabled={deleteTodo.isPending}
        >
          <Trash2 className="size-4" />
          {t("deleteCompletedButton", { count: completedCount })}
        </Button>
      </ConfirmDestructive>
    )}
    </>
  );
}
