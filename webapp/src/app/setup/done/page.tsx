"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ArrowRight, Check, Circle, CircleCheck, KeyRound, Loader2, RefreshCw } from "lucide-react";
import { JoinQr } from "@/components/join-qr";
import { PersonAvatar } from "@/components/person-avatar";
import { WizardProgress } from "@/components/setup/wizard-progress";
import {
  useCalendars, useDevices, useHolidayRegion, useMarkSetupCompleted, usePeople, useSetupState, useWeatherLocation,
} from "@/hooks";
import { useMinuteClock } from "@/hooks/use-minute-clock";
import { usePageTitle } from "@/hooks/use-page-title";
import { FROM_DONE } from "@/lib/first-run";
import { setupChecklist } from "@/lib/setup-checklist";
import { useFamilyStore } from "@/stores/family-store";
import { useFirstRunVisit } from "../setup-shell";

const RegionName = dynamic(() => import("@/components/setup/region-name").then((m) => m.RegionName), { ssr: false });

/** What a step that is done was set to. */
function StepValue({ step }: { step: ReturnType<typeof setupChecklist>[number]["key"] }) {
  const t = useTranslations("setup.done");
  const { setting } = useHolidayRegion();
  const { data: people = [] } = usePeople();
  const { data: calendars } = useCalendars();
  const { data: location } = useWeatherLocation();
  const { data: state } = useSetupState();

  switch (step) {
    case "region":
      return setting?.code ? <RegionName code={setting.code} /> : null;
    case "people":
      return (
        <span className="flex flex-wrap justify-end gap-1.5">
          {people.slice(0, 6).map((p) => (
            <PersonAvatar key={p.id} name={p.name} color={p.color} avatarUrl={p.avatar_url} size={28} />
          ))}
          {people.length > 6 && <span className="self-center">+{people.length - 6}</span>}
        </span>
      );
    case "calendar":
      return calendars?.length ? t("calendars", { count: calendars.length }) : t("connected");
    case "homeassistant":
      return t("connected");
    case "weather":
      return location?.city || t("coordinates");
    case "push":
      return t(state?.push_here ? "on" : "onElsewhere");
    case "pin":
      return t("pinSet");
  }
}

/** Every step, with what it was set to, or the way to catch up on it. */
function Summary() {
  const t = useTranslations("setup.done");
  const { data: state } = useSetupState();
  if (!state) return null;
  const steps = setupChecklist(state);
  const open = steps.some((s) => !s.done);
  const row = "flex min-h-12 items-center gap-3.5 py-1";
  const label = (key: string) => <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{t(`step_${key}`)}</span>;
  return (
    <Card className="p-4 sm:px-6 sm:py-5" data-testid="setup-summary">
      <h2 className="font-display text-lg font-medium">{t("summaryTitle")}</h2>
      <ul className="mt-1.5 divide-y divide-border/60">
        {steps.map((s) => (
          <li key={s.key} data-step={s.key} data-done={s.done}>
            {s.done ? (
              <div className={row}>
                <CircleCheck className="size-5 shrink-0 text-success" strokeWidth={1.75} role="img" aria-label={t("isDone")} />
                {label(s.key)}
                <span className="ml-auto min-w-0 text-right text-sm text-muted-foreground [overflow-wrap:anywhere]">
                  <StepValue step={s.key} />
                </span>
              </div>
            ) : (
              <Link href={`${s.href}?${FROM_DONE}`} className={`${row} rounded-lg`}>
                <Circle className="size-5 shrink-0 text-muted-foreground/70" strokeWidth={1.75} aria-hidden="true" />
                {label(s.key)}
                <span className="ml-auto flex shrink-0 items-center gap-1.5 text-sm font-medium text-primary-strong">
                  {t("catchUp")}
                  <ArrowRight className="size-4" aria-hidden="true" />
                </span>
              </Link>
            )}
          </li>
        ))}
      </ul>
      {open && state.checklist_open && <p className="mt-2.5 text-sm text-muted-foreground">{t("openHint")}</p>}
    </Card>
  );
}

const JUST_JOINED_MINUTES = 10;
const DEVICES_SHOWN = 6;

/** This device and the ones that joined, each as soon as it has: the devices come with the live updates. */
function JoinedDevices() {
  const t = useTranslations("setup.done");
  const { device } = useFamilyStore();
  const { data: devices = [] } = useDevices();
  const minute = useMinuteClock();
  const own = devices.find((d) => d.id === device?.id);
  const others = devices.filter((d) => d.id !== device?.id).reverse();
  const shown = others.slice(0, DEVICES_SHOWN);
  const names: { id: string; text: ReactNode }[] = [
    ...(own ? [{ id: own.id, text: t("thisDevice", { name: own.name }) }] : []),
    ...shown.map((d) => {
      const joined = d.created_at ? minute - Date.parse(d.created_at) / 60_000 : Infinity;
      return { id: d.id, text: joined < JUST_JOINED_MINUTES ? t("justJoined", { name: d.name }) : d.name };
    }),
  ];
  return (
    <ul aria-live="polite" className="mt-4 flex flex-wrap justify-center gap-x-5 gap-y-1.5 border-t pt-4 text-sm" data-testid="setup-devices">
      {names.map(({ id, text }) => (
        <li key={id} className="flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
          <Check className="size-[1.1rem] shrink-0 text-success" strokeWidth={1.75} aria-hidden="true" />
          <span className="min-w-0">{text}</span>
        </li>
      ))}
      {others.length > shown.length && <li>{t("moreDevices", { count: others.length - shown.length })}</li>}
    </ul>
  );
}

export default function SetupDonePage() {
  const t = useTranslations("setup.done");
  usePageTitle(t("title"));
  const common = useTranslations("common");
  const { mutateAsync } = useMarkSetupCompleted();
  // Here as well as in the list: finishing waits for this to be read again only while it is in use.
  useSetupState();
  const { family } = useFamilyStore();

  // The family code itself only as the end of a first run, to whoever just
  // set the family up. Opened later, on a wall screen say, this page points
  // to Settings, which may ask for the PIN.
  const visit = useFirstRunVisit();
  const [firstRun] = useState(() => visit.firstRun || family?.setup_completed === false);
  useEffect(() => {
    if (firstRun) visit.markFirstRun();
  }, [firstRun, visit]);
  const joinCode = firstRun ? family?.join_code : null;

  // Waited for also on the way back from a step caught up on: the request
  // reads the state again, and the list would still call that step open.
  const [phase, setPhase] = useState<"saving" | "failed" | "done">("saving");
  const submitted = useRef(false);
  // The promise rather than the mutation's own state: in strict mode the page
  // is mounted twice, and the second one never hears of the first's request.
  const settle = (request: Promise<unknown>) => request.then(() => setPhase("done"), () => setPhase("failed"));
  useEffect(() => {
    if (submitted.current) return;
    submitted.current = true;
    void settle(mutateAsync());
  }, [mutateAsync]);

  if (phase !== "done") {
    return (
      <Card className="p-6 text-center">
        {phase === "failed" ? (
          <div role="alert" className="space-y-4">
            <h1 className="text-xl font-medium">{t("saveFailed")}</h1>
            <Button
              onClick={() => {
                setPhase("saving");
                void settle(mutateAsync());
              }}
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              {common("serverUnreachableRetry")}
            </Button>
          </div>
        ) : (
          <p role="status" className="flex items-center justify-center gap-2">
            <Loader2 className="size-5 animate-spin" aria-hidden="true" />
            {t("saving")}
          </p>
        )}
      </Card>
    );
  }

  return (
    <>
      <WizardProgress current="done" />
      {/* data-setup-wide: the shell gives this page more width for its two columns (setup-shell.tsx). */}
      <div data-setup-wide="" className="grid gap-5 xl:grid-cols-[1.15fr_1fr] xl:gap-x-8">
        <div className="text-center xl:col-span-2 xl:grid xl:grid-cols-[auto_1fr_17rem] xl:items-center xl:gap-x-5 xl:text-left">
          <img
            src="/brand/character-done.svg"
            alt=""
            width="100"
            height="100"
            className="mx-auto mb-2.5 size-[4.5rem] rounded-full bg-[#F7F5EF] sm:mb-4 sm:size-[6.25rem] xl:m-0 xl:size-[5.25rem]"
          />
          <div>
            <h1 className="text-balance font-display text-[1.625rem] font-medium leading-tight tracking-tight sm:text-3xl">{t("title")}</h1>
            <p className="mx-auto mt-2.5 max-w-[44ch] text-pretty text-muted-foreground xl:mt-1.5 xl:max-w-none">{t("description")}</p>
          </div>
          <Button size="kiosk" className="mt-4 h-auto min-h-14 w-full whitespace-normal text-base sm:mt-5 xl:mt-0" asChild>
            <Link href="/">
              {t("cta")}
              <ArrowRight className="size-5" aria-hidden="true" />
            </Link>
          </Button>
        </div>

        <Summary />

        <Card className="p-4 sm:px-6 sm:py-5">
          <h2 className="flex items-center gap-2 font-display text-lg font-medium">
            <KeyRound className="size-5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />
            {t("connectTitle")}
          </h2>
          <p className="mb-4 mt-2 text-sm leading-normal text-muted-foreground">{t(joinCode ? "connectHintCode" : "connectHint")}</p>
          {joinCode ? (
            <>
              <JoinQr code={joinCode} hint={false} />
              <p className="mt-3 text-center font-mono text-[1.75rem] font-medium leading-tight tracking-[0.22em]" data-testid="setup-join-code">
                {joinCode}
              </p>
              <JoinedDevices />
            </>
          ) : (
            <Button variant="outline" className="h-auto min-h-12 w-full whitespace-normal" asChild>
              <Link href="/settings#join-code">{t("connectAction")}</Link>
            </Button>
          )}
        </Card>
      </div>
    </>
  );
}
