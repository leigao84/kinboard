"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { HomeAssistantUrlHint } from "@/components/settings/home-assistant-url-hint";
import { PinNotEnteredError, useSettingsPinRetry } from "@/components/settings/settings-pin-retry";
import { SecretField } from "@/components/settings/secret-field";
import { House, CheckCircle2, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { WizardHeading } from "@/components/setup/wizard-heading";
import { WizardProgress } from "@/components/setup/wizard-progress";
import { WizardStepFooter } from "@/components/setup/wizard-step-footer";
import { useHomeAssistantStatus, useSaveHomeAssistantSettings, useTestHomeAssistantConnection } from "@/hooks/use-home-assistant";
import { errorMessageKey } from "@/lib/user-error";

export default function SetupHomeAssistantPage() {
  const t = useTranslations("setup.homeassistant");
  // A connection made earlier: its address is shown, its token never leaves
  // the server. Left as it is, Continue changes nothing.
  const { data: status } = useHomeAssistantStatus();
  const connectedUrl = status?.url && status.access_token ? status.url : null;
  const [enteredUrl, setUrl] = useState<string | null>(null);
  const url = enteredUrl ?? connectedUrl ?? "";
  const [token, setToken] = useState("");
  const [testResult, setTestResult] = useState<
    | { ok: true; locationName: string }
    | { ok: false; message: string }
    | null
  >(null);

  const test = useTestHomeAssistantConnection();
  const save = useSaveHomeAssistantSettings();
  // The wizard has no PIN screen of its own; a family that has a PIN is asked over the step.
  const { withSettingsPin, pinPrompt } = useSettingsPinRetry();

  const revision = useRef(0);
  useEffect(() => () => { revision.current += 1; }, []);
  const invalidateTest = () => {
    revision.current += 1;
    setTestResult(null);
  };

  const withoutSlash = (address: string) => address.trim().replace(/\/+$/, "");
  const credentials = { url: withoutSlash(url), access_token: token.trim() };
  const unchanged = connectedUrl !== null && !token.trim() && credentials.url === withoutSlash(connectedUrl);
  const complete = !!credentials.url && !!credentials.access_token;

  const handleTest = async () => {
    const started = revision.current;
    setTestResult(null);
    try {
      const res = await withSettingsPin(() => test.mutateAsync(credentials));
      if (started !== revision.current) return false;
      const locationName: string = res?.config?.location_name ?? "Home Assistant";
      setTestResult({ ok: true, locationName });
      return true;
    } catch (err) {
      if (err instanceof PinNotEnteredError) return false;
      if (started === revision.current) {
        setTestResult({ ok: false, message: t(errorMessageKey(err, { statuses: { 401: "invalidToken" }, fallback: "fail" })) });
      }
      return false;
    }
  };

  const handleNext = async () => {
    if (unchanged || (!url.trim() && !token.trim())) return;
    if (!complete) {
      setTestResult({ ok: false, message: t("incomplete") });
      throw new Error("Incomplete Home Assistant details");
    }
    // The footer advances only after a successful save. Editing either field
    // invalidates a previous test, including one still in flight.
    if (!testResult?.ok && !(await handleTest())) {
      throw new Error("Home Assistant connection not confirmed");
    }
    try {
      await save.mutateAsync(credentials);
    } catch (err) {
      toast.error(t("saveFailed"));
      throw err;
    }
  };

  return (
    <>
      <WizardProgress current="homeassistant" />
      <Card><CardContent className="p-4 sm:p-6 md:p-8">
        <WizardHeading icon={House} title={t("title")} description={t("description")} />

        {unchanged && (
          <p role="status" className="mb-4 flex items-center gap-2 rounded-xl bg-secondary/40 p-3 text-sm [overflow-wrap:anywhere]" data-testid="setup-ha-connected">
            <CheckCircle2 className="size-4 shrink-0 text-success-strong" aria-hidden="true" />
            {t("already")}
          </p>
        )}

        <fieldset disabled={save.isPending} className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="ha-url">{t("urlLabel")}</Label>
            <Input
              id="ha-url"
              type="url"
              aria-describedby="ha-url-hint"
              placeholder={t("urlPlaceholder")}
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                invalidateTest();
              }}
            />
            <HomeAssistantUrlHint url={url} />
          </div>

          <SecretField
            id="ha-token"
            label={t("tokenLabel")}
            value={token}
            onChange={(value) => {
              setToken(value);
              invalidateTest();
            }}
            placeholder={t("tokenPlaceholder")}
            hint={t("tokenHelp")}
            showLabel={t("showToken")}
            hideLabel={t("hideToken")}
          />

          <Button
            variant="outline"
            onClick={handleTest}
            disabled={!complete || test.isPending}
            className="h-auto min-h-11 w-full whitespace-normal sm:w-auto sm:self-start"
          >
            {test.isPending ? t("testing") : t("test")}
          </Button>

          {testResult?.ok && (
            <div role="status" className="flex items-center gap-2 rounded-xl bg-secondary/40 p-3 text-sm [overflow-wrap:anywhere] text-success-strong">
              <CheckCircle2 className="size-4" />
              {t("ok", { locationName: testResult.locationName })}
            </div>
          )}
          {testResult && !testResult.ok && (
            <div role="status" className="flex items-center gap-2 rounded-xl bg-secondary/40 p-3 text-sm [overflow-wrap:anywhere] text-destructive">
              <AlertCircle className="size-4" />
              {testResult.message}
            </div>
          )}
        </fieldset>
      </CardContent></Card>

      {pinPrompt}
      <WizardStepFooter
        step="homeassistant"
        onNextClick={handleNext}
        disabled={test.isPending || save.isPending}
      />
    </>
  );
}
