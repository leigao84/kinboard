"use client";

import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useHomeAssistantStatus } from "@/hooks/use-home-assistant";
import { useSetting } from "@/hooks/use-queries";
import { openingRule } from "@/components/home-assistant/on-demand";
import { useOnDemand } from "@/components/on-demand-part";
import type { OpeningCall } from "@/lib/ha/opening";
import { isHaConnected } from "@/lib/ha-connection";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { useFamilyStore } from "@/stores/family-store";

/**
 * Whether this screen already knows that the server will want the PIN for a
 * call, so that the number pad comes up straight away instead of a question
 * first. Not knowing (still loading, a scene) is fine: the server decides, and
 * its refusal brings the pad up as well.
 */
export function usePinToOpen(): (call: OpeningCall, attributes?: Record<string, unknown>) => boolean {
  const familyId = useFamilyStore((s) => s.family?.id);
  const connected = isHaConnected(useHomeAssistantStatus().data);
  const { data: on } = useSetting<unknown>(SETTINGS_KEYS.haPinToOpen, null, { enabled: connected });
  const { data: pin } = useQuery({
    queryKey: ["pin-status", familyId],
    queryFn: async (): Promise<{ set: boolean }> => {
      const res = await fetch(`/api/pin?family_id=${familyId}`);
      if (!res.ok) throw new Error("Failed to load PIN status");
      return res.json();
    },
    enabled: !!familyId && on === true,
  });
  const asks = on === true && pin?.set === true;
  // The rule is only fetched for a family that uses it.
  const rule = useOnDemand(openingRule, asks);
  return useCallback(
    (call, attributes) => asks && !!rule?.opensSomething(call, (id) => (attributes ? { entity_id: id, attributes } : undefined)),
    [asks, rule],
  );
}
