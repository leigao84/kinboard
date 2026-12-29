"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { AlertTriangle, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HaLastReached } from "@/components/home-assistant/ha-last-reached";

/**
 * Why a page's Home Assistant values are missing or old: it does not answer,
 * or it refused the saved token. The second has a banner of its own because
 * its next step is its own: not waiting or trying again, but the settings
 * page, which already knows how to ask for a new token.
 *
 * `readOnly`: for a page that shows values rather than controls (the cars,
 * the energy page), which has no use for "nothing here can be controlled".
 */
export function HaPollNotice({
  tokenRejected,
  onRetry,
  retrying,
  readOnly = false,
}: {
  tokenRejected: boolean;
  onRetry: () => void;
  retrying: boolean;
  readOnly?: boolean;
}) {
  const t = useTranslations("homeAutomation");

  if (tokenRejected) {
    return (
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3 md:flex-row md:items-center"
      >
        <div className="flex min-w-0 items-center gap-3 md:flex-1">
          <AlertTriangle className="size-5 shrink-0 text-destructive" strokeWidth={1.75} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-display text-base font-semibold">{t("tokenRejectedTitle")}</p>
            <p className="text-sm text-muted-foreground">
              {t(readOnly ? "tokenRejectedValuesBody" : "tokenRejectedBody")}
              <HaLastReached />
            </p>
          </div>
        </div>
        <Button variant="outline" className="min-h-11 md:min-h-9 md:shrink-0" asChild>
          <Link href="/settings/homeassistant">{t("tokenRejectedAction")}</Link>
        </Button>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3 md:flex-row md:items-center"
    >
      <div className="flex min-w-0 items-center gap-3 md:flex-1">
        <WifiOff className="size-5 shrink-0 text-warning" strokeWidth={1.75} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-display text-base font-semibold">{t("unreachableTitle")}</p>
          <p className="text-sm text-muted-foreground">
            {t(readOnly ? "unreachableValuesBody" : "unreachableBody")}
            <HaLastReached />
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 md:shrink-0">
        <Button variant="outline" className="min-h-11 md:min-h-9" onClick={onRetry} disabled={retrying}>
          {t("unreachableRetry")}
        </Button>
        <Button variant="ghost" className="min-h-11 md:min-h-9" asChild>
          <Link href="/settings/homeassistant">{t("unreachableSettings")}</Link>
        </Button>
      </div>
    </div>
  );
}
