"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { WizardProgress } from "@/components/setup/wizard-progress";
import { WizardStepFooter } from "@/components/setup/wizard-step-footer";
import { DataLocationNote, PushContactField, SiteAddressField } from "@/components/setup/instance-fields";
import { useFinishInstanceSteps, useInstanceSetup, useSaveInstanceSetup, type InstanceSetupValues } from "@/hooks/use-instance-setup";
import { normaliseSiteUrl, normaliseVapidSubject, subjectForDisplay } from "@/lib/first-run";
import { usePageTitle } from "@/hooks/use-page-title";

/**
 * What belongs to the install (RFC-024 §8, step 1): its address, the contact
 * push services are given, and where its data lives. Leaving the step, by
 * Continue or Skip, closes it for good. Only the install's operator gets
 * here; anyone else is sent on to the family's steps.
 */
export default function SetupInstallPage() {
  const t = useTranslations("setup.install");
  usePageTitle(t("title"));
  const router = useRouter();
  const { data: instance, isLoading } = useInstanceSetup();
  const save = useSaveInstanceSetup();
  const [address, setAddress] = useState<string | null>(null);
  const finish = useFinishInstanceSteps();
  const [contact, setContact] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<{ address?: boolean; contact?: boolean }>({});

  useEffect(() => {
    if (!isLoading && instance && !instance.operator) router.replace("/setup");
  }, [isLoading, instance, router]);

  const stored = instance?.siteUrl?.source === "install" ? instance.siteUrl.value : null;
  // The address this page was opened at, which is what the RFC proposes.
  const suggested = stored ?? (typeof window !== "undefined" ? window.location.origin : "");
  const value = address ?? suggested;
  const fromEnvironment = instance?.siteUrl?.source === "environment";

  const storedContact = instance?.pushContact?.source === "install" ? instance.pushContact.value : null;
  const contactValue = contact ?? storedContact ?? "";
  const contactFromEnvironment = instance?.pushContact?.source === "environment";

  const handleNext = async () => {
    const origin = fromEnvironment ? null : normaliseSiteUrl(value);
    // Emptied: back to the default contact.
    const subject = contactValue.trim() === "" ? null : normaliseVapidSubject(contactValue);
    const wrong = {
      address: !fromEnvironment && !origin,
      contact: !contactFromEnvironment && contactValue.trim() !== "" && !subject,
    };
    if (wrong.address || wrong.contact) {
      setInvalid(wrong);
      throw new Error("invalid address or contact");
    }
    const changes: InstanceSetupValues = {};
    if (origin && origin !== stored) changes.site_url = origin;
    if (!contactFromEnvironment && (subject ? subjectForDisplay(subject) : null) !== storedContact) changes.vapid_subject = subject;
    if (Object.keys(changes).length === 0) return;
    try {
      await save.mutateAsync(changes);
    } catch (err) {
      console.error("setup/install: save failed:", err);
      toast.error(t("saveError"));
      throw err;
    }
  };

  if (isLoading || !instance?.operator) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <>
      <WizardProgress current="install" />
      <Card>
        <CardContent className="space-y-6 p-4 sm:p-6 md:p-8">
          <div>
            <h1 className="text-2xl font-display tracking-tight mb-2">{t("title")}</h1>
            <p className="text-muted-foreground text-sm">{t("description")}</p>
          </div>
          <SiteAddressField
            value={value}
            onChange={(v) => {
              setAddress(v);
              setInvalid((was) => ({ ...was, address: false }));
            }}
            source={instance.siteUrl?.source}
            inForce={instance.siteUrl?.value}
            invalid={invalid.address}
            disabled={save.isPending}
          />
          <PushContactField
            value={contactValue}
            onChange={(v) => {
              setContact(v);
              setInvalid((was) => ({ ...was, contact: false }));
            }}
            source={instance.pushContact?.source}
            inForce={instance.pushContact?.value}
            invalid={invalid.contact}
            disabled={save.isPending}
          />
          <DataLocationNote aio={instance.aio} />
        </CardContent>
      </Card>
      <WizardStepFooter
        step="install"
        onNextClick={handleNext}
        onLeave={() => finish.mutateAsync()}
        disabled={save.isPending || finish.isPending}
      />
    </>
  );
}
