"use client";

import { useQuery } from "@tanstack/react-query";
import { createClient } from "@/lib/db/client";
import { useFamilyStore } from "@/stores/family-store";
import type { PointAward } from "@/lib/todo-points";

/**
 * Each child's points, one row a child: the database adds the awards up
 * (docker/migrations/144_todo_point_totals.sql).
 */
export function useTodoPoints() {
  const familyId = useFamilyStore((state) => state.family?.id);
  return useQuery({
    queryKey: ["todo-point-awards", familyId],
    enabled: Boolean(familyId),
    queryFn: async () => {
      if (!familyId) return [];
      const db = createClient();
      const { data, error } = await db
        .from("todo_point_totals")
        .select("person_id,points")
        .eq("family_id", familyId);
      if (error) throw error;
      return (data ?? []) as PointAward[];
    },
  });
}
