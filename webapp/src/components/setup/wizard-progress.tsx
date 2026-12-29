"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { WizardStep } from "@/lib/first-run";
import { useWizardNav } from "@/components/setup/use-wizard-nav";

export type { WizardStep };

export function WizardProgress({ current }: { current: WizardStep }) {
  const t = useTranslations("setup");
  const { steps } = useWizardNav(current);
  const idx = Math.max(0, steps.indexOf(current));
  const total = steps.length;

  return (
    <div className="mb-5 w-full sm:mb-8" data-testid="wizard-progress" data-step={current}>
      <p className="mb-2 text-sm font-medium text-primary tabular-nums">
        {t("stepLabel", { current: idx + 1, total })}
      </p>
      <div
        role="progressbar"
        aria-label={t("stepLabel", { current: idx + 1, total })}
        aria-valuemin={1}
        aria-valuemax={total}
        aria-valuenow={idx + 1}
        className="flex gap-1.5"
      >
        {steps.map((s, i) => (
          <div
            key={s}
            className={cn(
              "h-2 flex-1 rounded-full transition-colors",
              i === idx ? "bg-primary" : i < idx ? "bg-primary/50" : "bg-secondary",
            )}
          />
        ))}
      </div>
    </div>
  );
}
