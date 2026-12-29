"use client";

import { useMemo } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { queryKeys, requireFamilyId, useSetting } from "./use-queries";
import { useFamilyStore } from "@/stores/family-store";
import { requireSettingRead } from "@/lib/setting-read";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { parseWasteWords, type WasteWords } from "@/lib/waste-words";

/** The words the family added for its bins (Settings → Widgets → Waste collection). None until they are read. */
export function useWasteWords(): WasteWords {
  const { data } = useSetting<unknown>(SETTINGS_KEYS.wasteWords, null);
  return useMemo(() => parseWasteWords(data), [data]);
}

/**
 * Saves all of the family's words. Each change sends the whole list, so the
 * saved one is shown at once and the mutation waits for the refetch, as
 * useSaveTimerPresets does: the next tap starts from this one's result.
 */
export function useSaveWasteWords() {
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();
  return useMutation({
    mutationFn: async (words: WasteWords) => {
      const familyId = requireFamilyId(family);
      requireSettingRead(queryClient, queryKeys.settings(familyId, SETTINGS_KEYS.wasteWords));
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ family_id: familyId, key: SETTINGS_KEYS.wasteWords, value: words }),
      });
      if (!res.ok) throw new Error("Failed to save the waste words");
      return words;
    },
    onSuccess: (words) => {
      const queryKey = queryKeys.settings(family?.id ?? "", SETTINGS_KEYS.wasteWords);
      queryClient.setQueryData(queryKey, words);
      return queryClient.invalidateQueries({ queryKey });
    },
  });
}
