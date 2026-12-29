"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import { cameFromDone, stepHref, type WizardStep } from "@/lib/first-run";
import { useWizardNav } from "@/components/setup/use-wizard-nav";

interface Props {
  /** The step this footer is on; Back and Continue follow the family's step list (lib/first-run.ts). */
  step: WizardStep;
  onNextClick?: () => void | Promise<void>;
  /** Runs on Skip as well as after a successful Continue, before leaving; never stops the user. */
  onLeave?: () => void | Promise<void>;
  nextLabel?: string;
  /** Render the "Skip for now" button — defaults to true. Pass false for the
   *  final step where there's nothing to skip. */
  showSkip?: boolean;
  /** Disable the primary button while a save is in flight. */
  disabled?: boolean;
}

export function WizardStepFooter({
  step,
  onNextClick,
  onLeave,
  nextLabel,
  showSkip = true,
  disabled,
}: Props) {
  const t = useTranslations("setup");
  const router = useRouter();
  const { back: backHref, next: nextHref } = useWizardNav(step);

  const leave = async () => {
    try {
      if (onLeave) await onLeave();
    } catch (err) {
      // Never a reason to keep someone on a skippable step.
      console.error(`setup/${step}: leaving failed:`, err);
    }
    router.push(cameFromDone() ? stepHref("done") : nextHref);
  };

  const goNext = async () => {
    try {
      if (onNextClick) await onNextClick();
    } catch {
      // The step's onNextClick threw — assume it surfaced its own error
      // (toast, inline message, etc.) and stay on the current page.
      return;
    }
    await leave();
  };

  // The three buttons share one row on a phone, with less room around them and
  // a short word for Skip; where they still don't fit (320px, a long language)
  // the row wraps instead of running off the screen.
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-y-2 sm:mt-8 sm:gap-2">
      <div className="flex max-w-full flex-wrap items-center gap-2">
        {backHref ? (
          <Button
            className="min-h-12 max-sm:px-2"
            variant="ghost"
            size="sm"
            onClick={() => router.push(cameFromDone() ? stepHref("done") : backHref)}
            data-testid="wizard-back"
          >
            <ArrowLeft className="size-4" />
            {t("back")}
          </Button>
        ) : (
          <span />
        )}
      </div>
      <div className="ml-auto flex max-w-full items-center gap-2">
        {showSkip && (
          <Button
            className="min-h-12 max-sm:px-2"
            variant="ghost"
            size="sm"
            onClick={leave}
            disabled={disabled}
            data-testid="wizard-skip"
          >
            <X className="size-4 max-sm:hidden" />
            <span className="sm:hidden">{t("skipStepShort")}</span>
            <span className="max-sm:hidden">{t("skipStep")}</span>
          </Button>
        )}
        <Button className="h-auto min-h-12 max-w-full whitespace-normal" onClick={goNext} disabled={disabled} data-testid="wizard-continue">
          {nextLabel ?? t("continue")}
          <ArrowRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}
