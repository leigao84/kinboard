"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { BrandLogo } from "@/components/brand-logo";
import { Button } from "@/components/ui/button";
import { LogOut } from "lucide-react";

/**
 * Whether this visit to the setup is the family's first run: the last page
 * shows the family code then, also on the way back from a step caught up on.
 * It lives as long as the wizard is open and is gone with it, so a wall
 * screen that opens the last page later does not show the code. Only the trip
 * to Google and back loads the wizard anew in between: `keepFirstRun` carries
 * the visit across it, in this tab and for as long as the connection may take.
 */
const FirstRunVisit = createContext({ firstRun: false, markFirstRun: () => {}, keepFirstRun: () => {} });
export const useFirstRunVisit = () => useContext(FirstRunVisit);

const KEPT_VISIT_KEY = "tiedenwerk_setup_first_run_until";
/** As long as the connection itself is good for (GOOGLE_STATE_TTL_S; that module is the server's). */
const KEPT_VISIT_MS = 30 * 60_000;

function readKeptVisit(): boolean {
  try {
    return Number(sessionStorage.getItem(KEPT_VISIT_KEY)) > Date.now();
  } catch {
    return false;
  }
}

function dropKeptVisit() {
  try {
    sessionStorage.removeItem(KEPT_VISIT_KEY);
  } catch {
    /* storage unavailable: nothing was kept */
  }
}

export function SetupShell({ children }: { children: React.ReactNode }) {
  const t = useTranslations("setup");
  const [firstRun, setFirstRun] = useState(readKeptVisit);
  const visit = useMemo(
    () => ({
      firstRun,
      markFirstRun: () => setFirstRun(true),
      keepFirstRun: () => {
        if (!firstRun) return;
        try {
          sessionStorage.setItem(KEPT_VISIT_KEY, String(Date.now() + KEPT_VISIT_MS));
        } catch {
          /* storage unavailable: the last page points to Settings for the code */
        }
      },
    }),
    [firstRun],
  );
  // Good for one way back, and gone when the wizard is left.
  useEffect(() => {
    dropKeptVisit();
    return dropKeptVisit;
  }, []);

  return (
    <main id="main-content" className="min-h-page flex flex-col safe-area-inset relative">
      <div className="page-gradient" />
      {/* A phone's row holds the logo and the way out; the language pills are a
          row of their own under it (max-sm:contents puts all three in one
          wrapping row), so a long "exit" (fr: "Quitter l'installation") never
          pushes the page sideways. */}
      <header className="relative z-10 flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pt-2 sm:justify-between sm:gap-y-2 sm:px-6 sm:py-4">
        <Link href="/" className="shrink-0" aria-label="Tiedenwerk">
          {/* 28px tall is ~153px wide, above the lock-up's 140px minimum. */}
          <BrandLogo variant="horizontal" alt="" className="h-7" />
        </Link>
        <div className="flex items-center gap-2 max-sm:contents">
          <LocaleSwitcher className="max-sm:order-last max-sm:ml-auto" />
          <Button variant="ghost" size="sm" className="min-h-11 max-sm:-my-1 max-sm:-mr-2 max-sm:ml-auto" asChild>
            <Link href="/">
              <LogOut className="size-4 mr-2" />
              {t("exit")}
            </Link>
          </Button>
        </div>
      </header>
      {/* px-4 on phones: .safe-area-inset on <main> already contributes
          16px per side, so px-6 here left only 310px of a 390px screen.
          The last page has two columns on a wide screen, and room for them. */}
      <div className="relative z-10 flex-1 flex items-start justify-center px-4 py-4 sm:px-6 sm:py-8">
        <div className="w-full max-w-2xl xl:has-[[data-setup-wide]]:max-w-[62rem]">
          <FirstRunVisit.Provider value={visit}>{children}</FirstRunVisit.Provider>
        </div>
      </div>
    </main>
  );
}
