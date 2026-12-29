import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFamilyStore } from "@/stores/family-store";
import { invalidateHaStates } from "./use-ha-states";
import { isPinRequired } from "@/lib/pin-session";
import type { Vehicle, VehicleInsert } from "@/types/database";

const VEHICLES_KEY = "vehicles";

export function useVehicles(wanted = true) {
  const { family } = useFamilyStore();
  return useQuery({
    queryKey: [VEHICLES_KEY, family?.id],
    enabled: wanted && Boolean(family?.id),
    queryFn: async (): Promise<Vehicle[]> => {
      const r = await fetch(`/api/vehicles?family_id=${family!.id}`);
      if (!r.ok) throw new Error(`vehicles: ${r.status}`);
      const json = (await r.json()) as { vehicles: Vehicle[] };
      return json.vehicles;
    },
  });
}

export function useVehicle(id: string | undefined) {
  const { family } = useFamilyStore();
  return useQuery({
    queryKey: [VEHICLES_KEY, "one", id, family?.id],
    enabled: Boolean(id) && Boolean(family?.id),
    queryFn: async (): Promise<Vehicle> => {
      const r = await fetch(`/api/vehicles/${id}?family_id=${family!.id}`);
      if (!r.ok) throw new Error(`vehicle: ${r.status}`);
      const json = (await r.json()) as { vehicle: Vehicle };
      return json.vehicle;
    },
  });
}

export function useSaveVehicle() {
  const qc = useQueryClient();
  const { family } = useFamilyStore();
  return useMutation({
    mutationFn: async (
      input: { id?: string } & Partial<VehicleInsert>,
    ): Promise<Vehicle> => {
      const isUpdate = Boolean(input.id);
      const url = isUpdate ? `/api/vehicles/${input.id}` : "/api/vehicles";
      const method = isUpdate ? "PATCH" : "POST";
      // family_id goes on both paths now: on create it sets the owner, on
      // update the route uses it to confirm the row is ours before touching it.
      const body = { ...input, family_id: family?.id };
      const r = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        // "pin_required" when the change touches what screens may do with the
        // car; the settings pages ask for the PIN and retry.
        const e = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(e.error ?? `save: ${r.status}`);
      }
      const json = (await r.json()) as { vehicle: Vehicle };
      return json.vehicle;
    },
    onSuccess: (saved) => {
      qc.invalidateQueries({ queryKey: [VEHICLES_KEY, family?.id] });
      qc.invalidateQueries({ queryKey: [VEHICLES_KEY, "one", saved.id, family?.id] });
      // The car's entities join the family's poll; ask it now.
      void invalidateHaStates(qc, family?.id);
    },
  });
}

export function useDeleteVehicle() {
  const qc = useQueryClient();
  const { family } = useFamilyStore();
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      const r = await fetch(`/api/vehicles/${id}?family_id=${family?.id ?? ""}`, {
        method: "DELETE",
      });
      if (!r.ok) {
        // A car that holds a guard needs the settings PIN to go
        // (app/api/vehicles/[id]); the settings pages ask for it and retry
        // (components/settings/settings-pin-retry.tsx).
        if (await isPinRequired(r)) throw new Error("pin_required");
        throw new Error(`delete: ${r.status}`);
      }
    },
    onSuccess: () => {
      void invalidateHaStates(qc, family?.id);
      qc.invalidateQueries({ queryKey: [VEHICLES_KEY, family?.id] });
    },
  });
}

