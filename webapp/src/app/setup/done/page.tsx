"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ArrowRight, KeyRound, Loader2, RefreshCw } from "lucide-react";
import { useMarkSetupCompleted, useSetupState } from "@/hooks";
import { useFamilyStore } from "@/stores/family-store";
import { JoinQr } from "@/components/join-qr";
import { usePageTitle } from "@/hooks/use-page-title";
import { setupChecklist } from "@/lib/setup-checklist";

export default function SetupDonePage() {
  const t = useTranslations("setup.done");
  usePageTitle(t("title"));
  const common = useTranslations("common");
  const { mutate, isSuccess, isError } = useMarkSetupCompleted();

  const tList = useTranslations("setup.checklist");
  const { data: state } = useSetupState();
  const skipped = state ? setupChecklist(state).filter((i) => !i.done) : [];

  const { family } = useFamilyStore();
  // The family code itself only as the end of a first run, to whoever just
  // set the family up. Opened later, on a wall screen say, this page points
  // to Settings, which may ask for the PIN.
  const [firstRun] = useState(() => family?.setup_completed === false);
  const joinCode = firstRun ? family?.join_code : null;

  const submitted = useRef(false);

  useEffect(() => {
    if (submitted.current) return;
    submitted.current = true;
    mutate();
  }, [mutate]);

  if (!isSuccess) {
    return (
      <Card className="p-6 text-center">
        {isError ? (
          <div role="alert" className="space-y-4">
            <h1 className="text-xl font-medium">{t("saveFailed")}</h1>
            <Button onClick={() => mutate()}>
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
    <div className="mx-auto max-w-lg text-center">
      <img
        src="/brand/character-done.svg"
        alt=""
        width="100"
        height="100"
        className="mx-auto mb-5 rounded-full bg-[#F7F5EF]"
      />
      <h1 className="text-3xl font-display font-medium tracking-tight">{t("title")}</h1>
      <p className="mt-3 text-muted-foreground">{t("description")}</p>
      <Button size="kiosk" className="mt-6 h-auto min-h-14 w-full whitespace-normal" asChild>
        <Link href="/">
          {t("cta")}
          <ArrowRight className="size-5" aria-hidden="true" />
        </Link>
      </Button>
      {skipped.length > 0 && (
        <Card className="mt-6" data-testid="setup-skipped">
          <CardContent className="p-5 text-left">
            <h2 className="font-medium">{t("skippedTitle")}</h2>
            <ul className="mt-2">
              {skipped.map((i) => (
                <li key={i.key}>
                  <Link href={i.href} className="flex min-h-11 items-center gap-3 rounded-lg px-2 text-sm transition-colors hover:bg-secondary/40">
                    <span className="flex-1">{tList(`item_${i.key}`)}</span>
                    <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
            {state?.checklist_open && <p className="mt-2 text-sm text-muted-foreground">{t("skippedHint")}</p>}
          </CardContent>
        </Card>
      )}
      <Card className="mt-6">
        <CardContent className="space-y-3 p-5 text-left">
          <h2 className="flex items-center gap-2 font-medium">
            <KeyRound className="size-5 shrink-0 text-primary" aria-hidden="true" />
            {t("connectTitle")}
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">{t(joinCode ? "connectHintCode" : "connectHint")}</p>
          {joinCode ? (
            <>
              <JoinQr code={joinCode} />
              <p className="py-1 text-center font-mono text-3xl font-medium tracking-[0.3em]" data-testid="setup-join-code">
                {joinCode}
              </p>
            </>
          ) : (
            <Button variant="outline" className="h-auto min-h-11 w-full whitespace-normal" asChild>
              <Link href="/settings#join-code">{t("connectAction")}</Link>
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
