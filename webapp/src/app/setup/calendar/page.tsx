"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { CalendarDays, Loader2, Check, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { WizardHeading } from "@/components/setup/wizard-heading";
import { WizardProgress } from "@/components/setup/wizard-progress";
import { WizardStepFooter } from "@/components/setup/wizard-step-footer";
import { getGoogleAuthUrl, useGoogleCalendars, useGoogleCalendarStatus, useGoogleCalendarSync, useGoogleSetup, useUpdateEnabledCalendars } from "@/hooks/use-google-calendar";
import { useCreateIcsCalendar } from "@/hooks/use-queries";
import { useDraft } from "@/hooks/use-draft";
import { useFamilyStore } from "@/stores/family-store";
import { isPinRequired } from "@/lib/pin-session";
import { GoogleCalendarPicker } from "@/components/setup/google-calendar-picker";
import { GoogleRedirectHint } from "@/components/settings/google-redirect-hint";
import { GoogleClientCard } from "@/components/settings/install-key-cards";
import { PinNotEnteredError, useSettingsPinRetry } from "@/components/settings/settings-pin-retry";
import { icsTestReasonKey } from "@/lib/ics-failure";
import { FROM_DONE, cameFromDone } from "@/lib/first-run";
import { useFirstRunVisit } from "../setup-shell";

interface TestResult {
  ok: boolean;
  eventCount?: number;
  reason?: string;
}

const DEFAULT_COLOR = "#3b82f6";

/** The feed typed so far, kept in this tab while Google's own pages are open. */
const FEED_DRAFT_KEY = "tiedenwerk_setup_feed";

function keepFeedDraft(name: string, url: string) {
  try {
    if (name || url) sessionStorage.setItem(FEED_DRAFT_KEY, JSON.stringify({ name, url }));
  } catch {
    /* storage unavailable: the feed is typed again */
  }
}

/** The kept feed. Read by the page's first render, which AuthGuard holds back until the browser's; never the server's. */
function readFeedDraft(): { name: string; url: string } | null {
  try {
    const raw = sessionStorage.getItem(FEED_DRAFT_KEY);
    const draft = raw ? (JSON.parse(raw) as { name?: unknown; url?: unknown }) : null;
    return draft ? { name: String(draft.name ?? ""), url: String(draft.url ?? "") } : null;
  } catch {
    return null;
  }
}

export default function SetupCalendarPage() {
  const t = useTranslations("setup.calendar");
  const tReasons = useTranslations("settings.ics.testReasons");
  const createIcs = useCreateIcsCalendar();
  // Without a Google client nothing can connect: the same fields as Settings
  // → Google Calendar, here (RFC-024 §8, step 4). Skippable like the rest.
  const tGoogle = useTranslations("settings.google");
  const { family } = useFamilyStore();
  const { data: googleSetup } = useGoogleSetup();
  const googleConfigured = googleSetup?.configured;
  const { data: googleStatus } = useGoogleCalendarStatus();
  const connected = !!googleStatus?.access_token && !googleStatus.needs_reauth;
  const { data: googleCalendars, isLoading: calendarsLoading, isError: calendarsFailed } = useGoogleCalendars(connected);
  const updateEnabled = useUpdateEnabledCalendars();
  const syncGoogle = useGoogleCalendarSync();
  const enabledDraft = useDraft(googleStatus?.enabled_calendars, (ids) => ids ?? []);
  const [name, setName] = useState(() => readFeedDraft()?.name ?? "");
  const [url, setUrl] = useState(() => readFeedDraft()?.url ?? "");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  // Back from Google: the kept feed is in the fields again, and a failure is said.
  const searchParams = useSearchParams();
  useEffect(() => {
    try {
      sessionStorage.removeItem(FEED_DRAFT_KEY);
    } catch {
      /* storage unavailable: nothing was kept */
    }
  }, []);

  const { keepFirstRun } = useFirstRunVisit();
  const connectGoogle = useCallback(() => {
    if (!family?.id) return;
    keepFeedDraft(name, url);
    keepFirstRun();
    window.location.href = getGoogleAuthUrl(family.id, cameFromDone() ? "setup-done" : "setup");
  }, [family, name, url, keepFirstRun]);

  // The wizard has no PIN screen of its own. In a family that has a PIN
  // already, it is asked for over the step and the connection starts again.
  const { withSettingsPin, pinPrompt } = useSettingsPinRetry();

  useEffect(() => {
    const error = searchParams.get("error");
    if (error === "pin_required") {
      let asked = false;
      withSettingsPin(async () => {
        if (asked) return connectGoogle();
        asked = true;
        throw new Error("pin_required");
      }).catch((err) => {
        if (!(err instanceof PinNotEnteredError)) throw err;
      });
    } else if (error) {
      toast.error(tGoogle("errorToastTitle"), { description: tGoogle("errorToastDescriptionPrefix", { error }) });
    }
    if (error || searchParams.get("success")) {
      window.history.replaceState({}, "", `/setup/calendar${cameFromDone() ? `?${FROM_DONE}` : ""}`);
    }
  }, [searchParams, tGoogle, withSettingsPin, connectGoogle]);

  const toggleGoogle = async (id: string) => {
    const enabled = enabledDraft.value;
    const next = enabled.includes(id) ? enabled.filter((c) => c !== id) : [...enabled, id];
    enabledDraft.set(next);
    try {
      await withSettingsPin(() => updateEnabled.mutateAsync(next));
      enabledDraft.settle();
    } catch (err) {
      enabledDraft.reset();
      if (err instanceof PinNotEnteredError) return;
      toast.error(tGoogle("errorToastTitle"), { description: tGoogle("toggleFailedToast") });
    }
  };

  // The first events come while the wizard goes on; later syncs run by themselves.
  const syncTicked = () => {
    if (connected && enabledDraft.value.length > 0) syncGoogle.mutate();
  };

  const revision = useRef(0);
  const invalidateTest = () => {
    revision.current += 1;
    setTestResult(null);
  };

  const handleTest = async () => {
    const started = revision.current;
    if (!url.trim()) return;
    setTesting(true);
    setTestResult(null);
    try {
      const data = await withSettingsPin(async () => {
        const res = await fetch("/api/calendar/test-ics", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: url.trim() }),
        });
        if (await isPinRequired(res)) throw new Error("pin_required");
        return (await res.json()) as TestResult;
      });
      if (started === revision.current) setTestResult(data);
    } catch (err) {
      if (err instanceof PinNotEnteredError) return;
      console.error("ICS feed test failed", err);
      if (started === revision.current) setTestResult({ ok: false });
    } finally {
      setTesting(false);
    }
  };

  const handleNext = async () => {
    // Nothing entered → behave like Skip; the footer navigates forward.
    if (!url.trim()) return;
    try {
      await withSettingsPin(() => createIcs.mutateAsync({
        name: name.trim() || t("defaultName"),
        color: DEFAULT_COLOR,
        ics_url: url.trim(),
        person_id: null,
        is_holidays: false,
        closes_school: false,
        is_waste_collection: false,
      }));
    } catch (err) {
      console.error("setup/calendar: save failed:", err);
      toast.error(t("saveError"));
      // Re-throw so the footer keeps the user on this step to retry.
      throw err;
    }
  };

  return (
    <>
      <WizardProgress current="calendar" />
      <Card><CardContent className="p-4 sm:p-6 md:p-8">
        <WizardHeading icon={CalendarDays} title={t("title")} description={t("description")} />

        {googleConfigured === false && <GoogleClientCard id="setup-google-client" />}

        {/* Google Calendar: Connect goes to Google and comes back to this step. */}
        <div className="rounded-2xl border border-border bg-secondary/25 p-4 my-5" data-testid="setup-google">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="font-medium text-sm">{t("googleTitle")}</p>
              <p className="text-xs text-muted-foreground mt-0.5 [overflow-wrap:anywhere]">
                {connected ? t("googlePick") : t("googleBody")}
              </p>
            </div>
            {!connected && (
              <Button
                variant="outline"
                size="sm"
                className="h-auto min-h-11 whitespace-normal"
                onClick={connectGoogle}
                disabled={!googleConfigured || !family?.id}
              >
                {t("googleButton")}
              </Button>
            )}
          </div>
          {connected && (
            <GoogleCalendarPicker
              calendars={googleCalendars}
              loading={calendarsLoading}
              failed={calendarsFailed}
              enabled={enabledDraft.value}
              disabled={updateEnabled.isPending}
              onToggle={toggleGoogle}
            />
          )}
        </div>

        {/* The address Google must know, right before it is needed. */}
        {googleConfigured && !connected && googleSetup?.redirectUri && (
          <GoogleRedirectHint
            redirectUri={googleSetup.redirectUri}
            fixed={googleSetup.redirectFixed}
            accepted={googleSetup.redirectAccepted}
          />
        )}

        {/* iCal feed — added in-wizard */}
        <p className="text-sm font-medium mb-3">{t("icsTitle")}</p>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <Label htmlFor="setup-cal-name">{t("nameLabel")}</Label>
            <Input
              id="setup-cal-name"
              placeholder={t("namePlaceholder")}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="setup-cal-url">{t("urlLabel")}</Label>
            <Input
              id="setup-cal-url"
              inputMode="url"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={t("urlPlaceholder")}
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                invalidateTest();
              }}
            />
            <p className="text-xs text-muted-foreground">{t("urlHint")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleTest}
              disabled={!url.trim() || testing}
              className="h-auto min-h-11 w-full whitespace-normal sm:w-auto sm:self-start"
            >
              {testing ? (
                <>
                  <Loader2 className="size-4 mr-2 animate-spin" />
                  {t("testingLabel")}
                </>
              ) : (
                t("testButton")
              )}
            </Button>
            {testResult && (
              <span
                role="status"
                className={`text-sm flex items-center gap-2 [overflow-wrap:anywhere] ${
                  testResult.ok ? "text-success-strong" : "text-destructive"
                }`}
              >
                {testResult.ok ? (
                  <Check className="size-4" />
                ) : (
                  <AlertCircle className="size-4" />
                )}
                {testResult.ok
                  ? testResult.eventCount === 0
                    ? t("testNoEvents")
                    : t("testSuccess", { count: testResult.eventCount ?? 0 })
                  : t("testFailed", { error: tReasons(icsTestReasonKey(testResult.reason)) })}
              </span>
            )}
          </div>
        </div>
      </CardContent></Card>

      {pinPrompt}
      <WizardStepFooter
        step="calendar"
        onNextClick={handleNext}
        onLeave={syncTicked}
        disabled={createIcs.isPending || updateEnabled.isPending}
      />
    </>
  );
}
