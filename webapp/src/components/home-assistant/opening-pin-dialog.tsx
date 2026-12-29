"use client";

import { useTranslations } from "next-intl";
import { SettingsPinDialog } from "@/components/settings/settings-pin-retry";
import type { PinCheck } from "@/lib/sign-in-failures";

/**
 * The number pad before something opens ("Opening needs the PIN", Settings →
 * Home Assistant): the pad every other PIN uses, saying what it is for. The
 * PIN goes out with the command and unlocks nothing else.
 */
export function OpeningPinDialog({
  name,
  send,
  onDone,
  onCancel,
  onFailed,
}: {
  /** What opens, in the family's word for it. */
  name: string;
  send: (pin: string) => Promise<PinCheck>;
  onDone: () => void;
  onCancel: () => void;
  onFailed: (error: unknown) => void;
}) {
  const t = useTranslations("homeAutomation");
  return (
    <SettingsPinDialog
      open
      description={t("pinToOpen", { name })}
      submit={send}
      onUnlocked={onDone}
      onCancel={onCancel}
      onFailed={onFailed}
    />
  );
}
