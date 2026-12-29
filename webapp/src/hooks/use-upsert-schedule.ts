"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/lib/db/client";
import { saveScheduleDay } from "@/lib/schedule-day";
import type { SchoolWeek } from "@/lib/timetable-day";
import { useFamilyStore } from "@/stores/family-store";
import type { Schedule } from "@/types/database";
import { queryKeys, requireFamilyId } from "./use-queries";

/**
 * Save one weekday of the regular timetable. Only Settings does, so it is a
 * file of its own and not in the index: everything in use-queries.ts is
 * loaded with Home.
 */
export function useUpsertSchedule() {
  const db = createClient();
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();

  return useMutation({
    /*
      `change` edits the day as it is stored now, not as this screen last
      read it. A bell-time save elsewhere moves the lessons' times in the
      database (migrations/126_schedule_bell_times.sql); writing back a whole
      day from an older read would put the old times back for that day.
    */
    mutationFn: async (schedule: {
      person_id: string;
      day_of_week: number;
      /** The A or B week it is for; null for a child with one timetable. */
      week: SchoolWeek | null;
      change: (current: unknown[]) => unknown[];
    }) => {
      const row = await saveScheduleDay(db, requireFamilyId(family), schedule);
      return row as Schedule;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.schedules(requireFamilyId(family)),
      });
    },
  });
}
