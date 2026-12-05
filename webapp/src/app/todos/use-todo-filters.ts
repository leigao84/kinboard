import { useState } from "react";

/** Who, open or done, and repeating or not: the list's three filters. */
export function useTodoFilters() {
  const [filterPerson, setFilterPerson] = useState<string>("all");
  const [filterStatus, setFilterStatus] = useState<"all" | "active" | "completed">("all");
  const [filterRecurrence, setFilterRecurrence] = useState<"all" | "recurring" | "once">("all");
  return {
    filterPerson, setFilterPerson,
    filterStatus, setFilterStatus,
    filterRecurrence, setFilterRecurrence,
  };
}

export type TodoFilters = ReturnType<typeof useTodoFilters>;
