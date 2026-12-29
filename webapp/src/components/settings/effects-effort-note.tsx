"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useEffectsEffort } from "@/hooks/use-effects-effort";
import { useMotion } from "@/hooks/use-motion";
import { chooseFullEffects, chooseMeasuredEffects } from "@/lib/effects-effort";

/**
 * Says that this device shows less than the full effects because it could
 * not keep up (lib/effects-effort.ts), and lets the family have them all
 * again. Nothing on a device that keeps up, nor with Animations reduced or
 * off, where nothing moves anyway.
 */
export function EffectsEffortNote() {
  const t = useTranslations("settings.effectsEffort");
  const { level, full } = useEffectsEffort();
  const motion = useMotion();
  if (motion !== "full" || (level === 0 && !full)) return null;
  return (
    <div data-testid="effects-effort" data-level={level} className="mt-4 flex flex-wrap items-center gap-3 rounded-lg bg-muted/40 p-3">
      <p className="min-w-0 flex-1 basis-56 text-sm">{full ? t("full") : t(level === 1 ? "fewer" : level === 2 ? "slower" : "still")}</p>
      <Button size="sm" variant="outline" onClick={full ? chooseMeasuredEffects : chooseFullEffects}>
        {full ? t("measureButton") : t("fullButton")}
      </Button>
    </div>
  );
}
