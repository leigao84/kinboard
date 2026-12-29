"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Lock } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { WizardHeading } from "@/components/setup/wizard-heading";
import { WizardProgress } from "@/components/setup/wizard-progress";
import { WizardStepFooter } from "@/components/setup/wizard-step-footer";
import { PinDigits, saveSettingsPin, type PinDigitsHandle } from "@/components/settings/pin-digits";
import { useSetupState } from "@/hooks";
import { relockSettings } from "@/lib/pin-session";
import { useFamilyStore } from "@/stores/family-store";

/**
 * The settings PIN (RFC-024 §8, last step): the same PIN as Settings →
 * Security, offered here because a wall screen needs it before anything
 * else. Last, because once it is set every other step's save would ask for
 * it. Typed twice, since nobody can see the dots they typed.
 */
export default function SetupPinPage() {
  const t = useTranslations("setup.pin");
  const { family } = useFamilyStore();
  const qc = useQueryClient();
  const { data: state } = useSetupState();
  const digits = useRef<PinDigitsHandle>(null);
  const [first, setFirst] = useState<string | null>(null);
  // The last attempt set nothing: the two entries differed, or saving failed.
  const [problem, setProblem] = useState<"mismatch" | "saveError" | null>(null);
  // Continue was pressed with the digits typed only once: nothing is set yet.
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const alreadySet = state?.has_pin === true && !saved;

  const onComplete = async (pin: string) => {
    if (!family?.id || saving) return;
    setUnconfirmed(false);
    if (first === null) {
      setFirst(pin);
      setProblem(null);
      digits.current?.reset();
      return;
    }
    if (pin !== first) {
      setFirst(null);
      setProblem("mismatch");
      digits.current?.reset();
      return;
    }
    setSaving(true);
    try {
      const result = await saveSettingsPin(family.id, pin);
      if (result === "pin_required") {
        // A PIN appeared meanwhile (another device): this one did not set it.
        relockSettings();
        toast.error(t("saveError"));
      } else {
        setSaved(true);
      }
      void qc.invalidateQueries({ queryKey: ["setup-state"] });
      void qc.invalidateQueries({ queryKey: ["pin-status", family.id] });
    } catch (err) {
      console.error("setup/pin: save failed:", err);
      toast.error(t("saveError"));
      setFirst(null);
      setProblem("saveError");
      digits.current?.reset();
    } finally {
      setSaving(false);
    }
  };

  // Typed once is not set, nor is a PIN that was mistyped or not saved. Going
  // on from here looked like a PIN had been chosen while Settings stayed open;
  // Skip is the way on without one.
  const onContinue = () => {
    if (saved || alreadySet || (first === null && problem === null)) return;
    setUnconfirmed(true);
    digits.current?.reset();
    throw new Error("PIN not confirmed");
  };

  return (
    <>
      <WizardProgress current="pin" />
      <Card>
        <CardContent className="p-4 sm:p-6 md:p-8">
          <WizardHeading icon={Lock} title={t("title")} description={t("description")} />

          {saved ? (
            <div className="flex flex-col items-center gap-4 pb-2" data-testid="setup-pin-saved">
              <p className="flex items-center gap-2 font-medium" role="status">
                <CheckCircle2 className="size-5 text-success" strokeWidth={1.75} aria-hidden="true" />
                {t("saved")}
              </p>
              {/* The four fields, filled: what they held is gone. */}
              <div className="flex gap-3" aria-hidden="true">
                {[0, 1, 2, 3].map((i) => (
                  <span key={i} className="grid h-[3.25rem] w-[3.25rem] place-items-center rounded-xl border-2 border-success bg-success/[0.08] sm:h-16 sm:w-14">
                    <span className="size-[0.7rem] rounded-full bg-foreground" />
                  </span>
                ))}
              </div>
              <p className="max-w-prose text-center text-sm text-muted-foreground">{t("hint")}</p>
            </div>
          ) : alreadySet ? (
            <p className="py-4 text-sm text-muted-foreground" data-testid="setup-pin-already">
              {t("already")}
            </p>
          ) : (
            <div className="flex flex-col items-center gap-3 sm:gap-4">
              <p className="text-center font-medium" aria-live="polite" data-testid="setup-pin-prompt" id="setup-pin-prompt">
                {problem ? (
                  <span className="text-destructive">{t(problem)}</span>
                ) : first === null ? (
                  t("enter")
                ) : unconfirmed ? (
                  <span className="text-destructive">{t("unconfirmed")}</span>
                ) : (
                  t("confirm")
                )}
              </p>
              <PinDigits ref={digits} idPrefix="setup-pin" labelledBy="setup-pin-prompt" onComplete={onComplete} disabled={saving} />
              <p className="max-w-prose text-center text-sm text-muted-foreground max-sm:hidden">{t("hint")}</p>
            </div>
          )}
        </CardContent>
      </Card>
      <WizardStepFooter step="pin" onNextClick={onContinue} showSkip={!saved && !alreadySet} disabled={saving} />
    </>
  );
}
