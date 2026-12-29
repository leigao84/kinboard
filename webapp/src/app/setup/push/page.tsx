"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, BellRing, Cake, CalendarDays, CheckCircle2, Monitor, Send, ShoppingCart, Smartphone, SquareCheck,
  type LucideIcon,
} from "lucide-react";
import { BusyIcon } from "@/components/busy-icon";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { HttpsGuideLink } from "@/components/https-guide-link";
import { WizardHeading } from "@/components/setup/wizard-heading";
import { WizardProgress } from "@/components/setup/wizard-progress";
import { WizardStepFooter } from "@/components/setup/wizard-step-footer";
import { useSetupState } from "@/hooks";
import { useDevicePush } from "@/hooks/use-device-push";
import { useInstanceSetup } from "@/hooks/use-instance-setup";
import { sendTestNotification, usePushServerConfigured } from "@/hooks/use-push-notifications";
import { pushStepTooEarly } from "@/lib/first-run";
import { useFamilyStore } from "@/stores/family-store";

const KINDS: { key: "events" | "tasks" | "shopping" | "birthdays"; icon: LucideIcon }[] = [
  { key: "events", icon: CalendarDays },
  { key: "tasks", icon: SquareCheck },
  { key: "shopping", icon: ShoppingCart },
  { key: "birthdays", icon: Cake },
];

/** Why this device cannot have notifications, and what to do about it. */
function NotPossible({ testId, title, children }: { testId: string; title: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-4 rounded-2xl border p-3 sm:px-4" data-testid={testId}>
      <AlertTriangle className="size-6 shrink-0 text-warning" strokeWidth={1.75} aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-medium">{title}</p>
        <div className="space-y-1 text-sm leading-normal text-muted-foreground">{children}</div>
      </div>
    </div>
  );
}

/**
 * Notifications (RFC-024 §8): the switch for this device, as in Settings →
 * Notifications, with the browser's own question and a test. Every family
 * gets it, late enough to know what there is to be told about. Nothing is
 * turned on unless the switch is tapped.
 */
export default function SetupPushPage() {
  const t = useTranslations("setup.push");
  const tSettings = useTranslations("settings.notifications");
  const router = useRouter();
  const queryClient = useQueryClient();
  const { family, device } = useFamilyStore();
  const { data: state } = useSetupState();
  const { data: instance } = useInstanceSetup();
  const push = useDevicePush(tSettings("desktopFailed"));
  const { desktop, isSubscribed } = push;
  const serverConfigured = usePushServerConfigured();
  const [sending, setSending] = useState(false);
  const [test, setTest] = useState<{ success: boolean; error?: string } | null>(null);

  // Open on the old second step while the server was updated.
  const tooEarly = pushStepTooEarly(state, instance);
  useEffect(() => {
    if (tooEarly) router.replace("/setup");
  }, [tooEarly, router]);

  const toggle = async (on: boolean) => {
    setTest(null);
    await (on ? push.subscribe() : push.unsubscribe());
    void queryClient.invalidateQueries({ queryKey: ["setup-state"] });
  };

  const sendTest = async () => {
    if (!device?.id || !family?.id) return;
    setSending(true);
    setTest(null);
    setTest(await sendTestNotification(device.id, family.id));
    setSending(false);
  };

  const DeviceIcon = desktop.available || device?.is_kiosk ? Monitor : Smartphone;

  return (
    <>
      <WizardProgress current="push" />
      <Card>
        <CardContent className="p-4 sm:p-6 md:p-8">
          <WizardHeading icon={BellRing} title={t("title")} description={t("description")} />

          {push.unsupportedReason === "no-https" ? (
            <NotPossible testId="push-needs-https" title={t("needsHttpsTitle")}>
              <p>
                {t("needsHttps")} <HttpsGuideLink testId="push-https-guide" />
              </p>
            </NotPossible>
          ) : push.unsupportedReason === "ios-not-installed" ? (
            <NotPossible testId="push-needs-home-screen" title={tSettings("unsupportediOSTitle")}>
              <p>{tSettings("unsupportediOSDescription")}</p>
            </NotPossible>
          ) : push.unsupportedReason ? (
            <NotPossible testId="push-unsupported" title={tSettings("unsupportedTitle")}>
              <p>{tSettings("unsupportedDescription")}</p>
            </NotPossible>
          ) : desktop.available && desktop.systemPermission === "unsupported" ? (
            <NotPossible testId="push-unsupported" title={tSettings("desktopMacUnsupportedTitle")}>
              <p>{tSettings("desktopMacUnsupportedDescription")}</p>
            </NotPossible>
          ) : serverConfigured === false && !desktop.available ? (
            <NotPossible testId="push-not-ready" title={t("notReadyTitle")}>
              <p>{t("notReady")}</p>
            </NotPossible>
          ) : push.permission === "denied" ? (
            <NotPossible testId="push-blocked" title={tSettings("blockedTitle")}>
              <p>{t("blocked")}</p>
            </NotPossible>
          ) : (
            <>
              <div className="flex min-h-[4.5rem] items-center gap-4 rounded-2xl border bg-primary/5 p-3 sm:px-4">
                <DeviceIcon className="size-6 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="font-medium" id="setup-push-label">{t("thisDevice")}</p>
                  <p className="text-sm text-muted-foreground" data-testid="setup-push-state">
                    {t(isSubscribed ? "on" : "off")}
                  </p>
                </div>
                <Switch
                  data-testid="setup-push-switch"
                  aria-labelledby="setup-push-label"
                  checked={isSubscribed}
                  onCheckedChange={(on) => void toggle(on)}
                  disabled={push.isLoading}
                  // A 48px target around the 28px switch.
                  className="relative before:absolute before:-inset-x-1 before:-inset-y-3 before:content-['']"
                />
              </div>
              {push.error && (
                <p role="alert" className="mt-3 text-sm text-destructive">{push.error}</p>
              )}
              {device?.is_kiosk && !isSubscribed && (
                <p className="mt-3 text-sm text-muted-foreground" data-testid="setup-push-wall">{t("wallScreen")}</p>
              )}
              {desktop.available && (desktop.systemPermission === "denied" || desktop.systemPermission === "pending" || desktop.systemPermission === "error") && (
                <p className="mt-3 text-sm text-muted-foreground" data-testid="setup-push-mac">
                  {tSettings(
                    desktop.systemPermission === "denied" ? "desktopMacDenied"
                    : desktop.systemPermission === "pending" ? "desktopMacPending"
                    : "desktopMacError",
                  )}
                </p>
              )}
              {desktop.available && isSubscribed && (
                <p className="mt-3 text-sm text-muted-foreground">
                  {tSettings(
                    desktop.background === "tray" ? "desktopBackgroundTray"
                    : desktop.background === "dock" ? "desktopBackgroundDock"
                    : "desktopBackgroundNone",
                  )}
                </p>
              )}
              {isSubscribed && (
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-3">
                  <Button
                    variant="outline"
                    className="min-h-12 border-primary bg-primary/[0.08] text-primary-strong"
                    onClick={() => void sendTest()}
                    disabled={sending}
                    data-testid="setup-push-test"
                  >
                    <BusyIcon busy={sending} icon={Send} className="size-4" />
                    {tSettings("testButton")}
                  </Button>
                  <p role="status" className="min-w-0 text-sm">
                    {test?.success ? (
                      <span className="flex items-center gap-1.5 text-success-strong">
                        <CheckCircle2 className="size-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        {tSettings("testSuccess")}
                      </span>
                    ) : test ? (
                      <span className="text-destructive">{t("testFailed")}</span>
                    ) : null}
                  </p>
                </div>
              )}
            </>
          )}

          <section className="mt-4 sm:mt-6">
            <h2 className="font-display text-base font-medium">{t("whatTitle")}</h2>
            <ul className="mt-1.5">
              {KINDS.map(({ key, icon: Icon }) => (
                <li key={key} className="flex min-h-[2.4rem] items-center gap-3.5 sm:min-h-11">
                  <Icon className="size-5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />
                  <p className="flex min-w-0 flex-wrap items-baseline gap-x-2.5">
                    {t(`what_${key}`)} <span className="text-sm text-muted-foreground">{t(`when_${key}`)}</span>
                  </p>
                </li>
              ))}
            </ul>
          </section>
          <p className="mt-4 border-t pt-4 text-sm leading-normal text-muted-foreground">{t("deviceHint")}</p>
        </CardContent>
      </Card>
      <WizardStepFooter step="push" />
    </>
  );
}
