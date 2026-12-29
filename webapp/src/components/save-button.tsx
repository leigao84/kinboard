"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { useTranslations } from "next-intl";
import { Check, type LucideIcon } from "lucide-react";
import { BusyIcon } from "@/components/busy-icon";
import { Button, type ButtonProps } from "@/components/ui/button";
import { MARK_MS, announce } from "@/components/entry-mark";
import { cn } from "@/lib/utils";

/** `[saved, flash]`: true for two seconds after `flash()`, said to a screen reader too. */
export function useSavedFlash(): [boolean, () => void] {
  const text = useTranslations("common")("saved");
  const [saved, setSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const flash = useCallback(() => {
    setSaved(true);
    announce(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaved(false), MARK_MS);
  }, [text]);
  return [saved, flash];
}

/**
 * A settings page's Save button. It says "Saved" itself for two seconds
 * (useSavedFlash) instead of a message at the edge of the screen, and is wide
 * enough for either word from the start.
 */
export function SaveButton({
  saving = false,
  saved,
  icon = Check,
  disabled,
  onClick,
  children,
  ...props
}: ButtonProps & { saving?: boolean; saved: boolean; icon?: LucideIcon }) {
  const t = useTranslations("common");
  // Not greyed out while it says so, although there may be nothing left to save:
  // a tap then does nothing. Something changed meanwhile is saved as ever.
  const guarded = (event: MouseEvent<HTMLButtonElement>) => {
    if (disabled) event.preventDefault();
    else onClick?.(event);
  };
  const face = "inline-flex min-w-0 items-center justify-center gap-2 [grid-area:1/1]";
  return (
    <Button {...props} disabled={saving || (!!disabled && !saved)} onClick={guarded} data-saved={saved ? "" : undefined}>
      <span className="inline-grid min-w-0">
        <span className={cn(face, saved && "invisible")}>
          <BusyIcon busy={saving} icon={icon} className="size-4" />
          {children}
        </span>
        {saved ? (
          <span className={face}>
            <Check className="size-4" aria-hidden="true" />
            {t("saved")}
          </span>
        ) : (
          // Only its width, so that the button never jumps.
          <span className={cn(face, "invisible pl-6 after:content-[attr(data-word)]")} data-word={t("saved")} aria-hidden="true" />
        )}
      </span>
    </Button>
  );
}
