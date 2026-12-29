"use client";

import { useQuery } from "@tanstack/react-query";
import { createClient } from "@/lib/db/client";
import { useFamilyStore } from "@/stores/family-store";
import { mondayOf, type ScheduleChange } from "@/lib/timetable-day";
import { queryKeys, requireFamilyId } from "./use-queries";

/**
 * The family's one-day changes to the timetable (`schedule_changes`), from
 * the Monday of the week `today` is in. Every screen that shows lessons asks
 * for the same rows, so they share one read. Writing one is in
 * use-change-lesson.ts, so that Home does not load it.
 */
export function useScheduleChanges(today: string) {
  const db = createClient();
  const { family } = useFamilyStore();
  const from = mondayOf(today);

  return useQuery({
    queryKey: [...queryKeys.scheduleChanges(family?.id ?? ""), from],
    queryFn: async () => {
      const { data, error } = await db
        .from("schedule_changes")
        .select("person_id, day, period, start_time, end_time, cancelled, subject, room, note")
        .eq("family_id", requireFamilyId(family))
        .gte("day", from)
        .order("day");
      if (error) throw error;
      return data as ScheduleChange[];
    },
    enabled: !!family?.id,
  });
}
