"use client";

import Link from "next/link";
import { KeyRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { isPinRequiredError } from "@/components/settings/settings-pin-retry";
import { useSetting, useUpdateSetting } from "@/hooks/use-queries";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { useFamilyStore } from "@/stores/family-store";

/**
 * "Opening needs the PIN" (lib/ha/opening-guard.ts): off until a family turns it
 * on, and only there to turn on once it has a PIN.
 */
export function PinToOpenCard() {
  const t = useTranslations("settings.homeassistant");
  const familyId = useFamilyStore((s) => s.family?.id);
  const { data: on } = useSetting<unknown>(SETTINGS_KEYS.haPinToOpen, null);
  const update = useUpdateSetting();
  const { data: pin } = useQuery({
    queryKey: ["pin-status", familyId],
    queryFn: async (): Promise<{ set: boolean }> => {
      const res = await fetch(`/api/pin?family_id=${familyId}`);
      if (!res.ok) throw new Error("Failed to load PIN status");
      return res.json();
    },
    enabled: !!familyId,
  });

  return (
    <Card id="pin-to-open" data-setting="pin-to-open">
      <div className="flex flex-wrap items-start justify-between gap-4 p-4 sm:p-6">
        <div className="flex min-w-0 flex-[1_1_16rem] items-start gap-3">
          <div className="rounded-lg bg-primary/10 p-2">
            <KeyRound className="size-5 text-primary" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="font-medium">{t("pinToOpenHeading")}</h2>
            <p className="text-sm text-muted-foreground">{t("pinToOpenHint")}</p>
            <p className="mt-2 text-xs text-muted-foreground">{t("pinToOpenLimits")}</p>
          </div>
        </div>
        {pin?.set === true && (
          <div className="flex shrink-0 items-center gap-2">
            <Label htmlFor="pin-to-open-switch" className="text-sm">
              {t("pinToOpenLabel")}
            </Label>
            <Switch
              id="pin-to-open-switch"
              checked={on === true}
              disabled={update.isPending}
              onCheckedChange={(next) =>
                void update.mutateAsync({ key: SETTINGS_KEYS.haPinToOpen, value: next }).catch((err: unknown) => {
                  // The PIN screen is back up by itself (useUpdateSetting).
                  if (!isPinRequiredError(err)) toast.error(t("safetyAlertsSaveFailed"));
                })
              }
            />
          </div>
        )}
        {pin?.set === false && (
          <div className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5">
            <p className="text-sm">{t("pinToOpenNoPin")}</p>
            <Button asChild variant="outline" size="sm" className="min-h-11">
              <Link href="/settings#pin">{t("pinToOpenSetPin")}</Link>
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
