"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFamilyStore } from "@/stores/family-store";

export interface SetupState {
  setup_completed: boolean;
  has_family: boolean;
  has_holiday_region: boolean;
  has_people: boolean;
  has_calendar: boolean;
  has_home_assistant: boolean;
  has_weather_location: boolean;
  /** Notifications are on for some device of the family. Absent when that could not be read. */
  has_push?: boolean;
  /** …and for this one. */
  push_here?: boolean;
  /** Absent from a server older than RFC-024 §8's PIN step. */
  has_pin?: boolean;
  /** Whether the list of skipped steps stays on Home after the wizard. */
  checklist_open?: boolean;
}

export function useSetupState() {
  const { family } = useFamilyStore();
  return useQuery<SetupState>({
    queryKey: ["setup-state", family?.id],
    enabled: !!family?.id,
    queryFn: async () => {
      const r = await fetch(`/api/setup/state?family_id=${family!.id}`);
      if (!r.ok) throw new Error("failed to load setup state");
      return r.json();
    },
    staleTime: 60 * 1000,
    retry: false,
  });
}

export function useMarkSetupCompleted() {
  const qc = useQueryClient();
  const { family } = useFamilyStore();
  return useMutation({
    mutationFn: async () => {
      if (!family?.id) throw new Error("no family");
      const r = await fetch("/api/setup/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ family_id: family.id }),
      });
      if (!r.ok) throw new Error("failed to mark setup completed");
      return r.json() as Promise<{ ok: true }>;
    },
    onSuccess: () => {
      // Joining on the same screen also consults the persisted family.
      // Never overwrite a new session if this request finished after sign-out.
      const current = useFamilyStore.getState();
      if (current.family && current.family.id === family?.id && !current.family.setup_completed) {
        current.setFamily({ ...current.family, setup_completed: true });
      }
      // Waited for: the last page lists what is still open, and the state from
      // the start of the wizard would name steps that were just done.
      return qc.invalidateQueries({ queryKey: ["setup-state", family?.id] });
    },
  });
}
