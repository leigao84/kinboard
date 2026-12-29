"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { announce, markEntry } from "@/components/entry-mark";

/** How long the list has to draw what was saved: a new entry comes with the reload after it. */
const WAIT_MS = 1_500;

/**
 * After a save: the entry lights up in its place for two seconds with "Saved"
 * on it, and the page scrolls there when it is out of sight. The entry is
 * whatever carries `data-entry={id}`. Only when it is not on the page
 * (filtered out, on another day) does a message at the edge say so instead,
 * in the words of `elsewhere` when given; null says nothing, for a save that
 * has a message of its own (with Undo, say).
 */
export function useShowSaved() {
  const saved = useTranslations("common")("saved");
  return useCallback(
    (id: string | undefined, elsewhere: string | null = saved) => {
      const started = performance.now();
      const sayElsewhere = () => {
        if (elsewhere !== null) toast.success(elsewhere);
      };
      const look = () => {
        if (id && markEntry({ id }, "saved", { label: saved, onGone: sayElsewhere })) announce(saved);
        else if (id && performance.now() - started < WAIT_MS) setTimeout(look, 50);
        else sayElsewhere();
      };
      // After the dialog that saved has gone.
      setTimeout(look, 0);
    },
    [saved],
  );
}
