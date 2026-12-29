"use client";

import { useState, useEffect } from "react";
import { usePublicDemo } from "@/components/public-demo";
import { useEntrance } from "@/hooks/use-entrance";
import { useIsStandalone } from "@/hooks";
import { motion, AnimatePresence } from "framer-motion";
import { ShoppingCart, X, Smartphone, ExternalLink, Compass } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { markEinkaufenEntry } from "@/lib/einkaufen-entry";
import { useBrowserValue } from "@/hooks/use-browser-value";
import { useFamilyStore } from "@/stores/family-store";

const DISMISSED_COOKIE_NAME = "shopping-pwa-prompt-dismissed";
// Separate dismiss state for the "open in Safari" hint shown when the
// user is already inside the Tiedenwerk PWA on iOS — they may dismiss
// the install prompt itself but want to be reminded later about
// installing the Shopping app from Safari, or vice versa.
const STANDALONE_HINT_DISMISSED_COOKIE = "shopping-pwa-standalone-hint-dismissed";

function getCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp("(^| )" + name + "=([^;]+)"));
  return match ? decodeURIComponent(match[2]) : null;
}

function setCookie(name: string, value: string, days: number = 365): void {
  if (typeof document === "undefined") return;
  const expires = new Date();
  expires.setTime(expires.getTime() + days * 24 * 60 * 60 * 1000);
  document.cookie = `${name}=${encodeURIComponent(value)};expires=${expires.toUTCString()};path=/;SameSite=Lax`;
}

/**
 * A phone: a touch screen whose shorter side is under 600 CSS pixels. A
 * tablet, a wall panel and a desktop are not — installing the shop app on
 * them makes no sense, and the card used to sit on all of them (on the
 * kitchen wall too) until somebody dismissed it for a year.
 */
export function isPhoneScreen(): boolean {
  if (typeof window === "undefined") return false;
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const shortSide = Math.min(window.screen?.width ?? 0, window.screen?.height ?? 0) || Math.min(window.innerWidth, window.innerHeight);
  return coarse && shortSide > 0 && shortSide < 600;
}

/**
 * The card that offers the shop app (/einkaufen) for installing. Phones only,
 * never on a kiosk device: the button in the /shopping header stays everywhere.
 */
export function ShoppingInstallPrompt() {
  const publicDemo = usePublicDemo();
  const isPhone = useBrowserValue(isPhoneScreen, false);
  const isKioskDevice = useFamilyStore((s) => !!s.device?.is_kiosk);
  // A phone visiting the public demo should never be prompted to install
  // a stranger's shared shopping list on its home screen.
  if (!isPhone || isKioskDevice || publicDemo) return null;
  return <PhoneInstallPrompt />;
}

function PhoneInstallPrompt() {
  const t = useTranslations("components.shoppingPrompt");
  const entrance = useEntrance({ duration: 0.18 });
  const [showPrompt, setShowPrompt] = useState(false);
  const isIOS = useBrowserValue(() => /iPad|iPhone|iPod/.test(navigator.userAgent), false);
  const isStandalone = useIsStandalone();
  // Dismissed before, on this device: checked in both cookie and localStorage (migration).
  const dismissedBefore = useBrowserValue(
    () => {
      if (getCookie(DISMISSED_COOKIE_NAME) === "true") return true;
      try { return localStorage.getItem(DISMISSED_COOKIE_NAME) === "true"; } catch { return false; }
    },
    false,
  );
  const hintDismissedBefore = useBrowserValue(() => getCookie(STANDALONE_HINT_DISMISSED_COOKIE) === "true", false);
  const [dismissedNow, setDismissed] = useState(false);
  const [hintDismissedNow, setHintDismissed] = useState(false);
  const dismissed = dismissedBefore || dismissedNow;
  const hintDismissed = hintDismissedBefore || hintDismissedNow;

  useEffect(() => {
    if (dismissedBefore) {
      // Migrate to a cookie if the old localStorage value was the only one.
      if (getCookie(DISMISSED_COOKIE_NAME) !== "true") {
        setCookie(DISMISSED_COOKIE_NAME, "true");
      }
      return;
    }

    // Show prompt after a short delay
    if (!isStandalone) {
      const timer = setTimeout(() => setShowPrompt(true), 2000);
      return () => clearTimeout(timer);
    }
    // Depends on isStandalone because useIsStandalone resolves after mount:
    // reading it once would schedule the prompt on an installed app before the
    // real launch mode is known. Re-running clears the timer when it flips.
  }, [isStandalone, dismissedBefore]);

  const handleDismiss = () => {
    setShowPrompt(false);
    setDismissed(true);
    // Store in both cookie (cross-PWA) and localStorage (backwards compat)
    setCookie(DISMISSED_COOKIE_NAME, "true");
    try { localStorage.setItem(DISMISSED_COOKIE_NAME, "true"); } catch { /* The cookie still works. */ }
  };

  const handleHintDismiss = () => {
    setHintDismissed(true);
    setCookie(STANDALONE_HINT_DISMISSED_COOKIE, "true");
  };

  // Special case: inside the Tiedenwerk PWA on iOS. The install prompt
  // can't fire here because iOS only allows "Add to Home Screen" from
  // Safari, not from another installed PWA. Show a small explainer
  // pointing the user at Safari (separately dismissible) instead of
  // silently hiding — otherwise users searching for the prompt inside
  // the PWA hit a wall with no signal as to where to find it.
  if (isStandalone && isIOS && !hintDismissed) {
    return (
      <motion.div
        {...entrance}
        className="mb-6"
      >
        <Card className="p-4 border-info/30 bg-info/5">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-xl bg-info/20 shrink-0">
              <Compass className="size-5 text-info" />
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="font-medium text-info-strong">{t("iosStandaloneHintTitle")}</h3>
              <p className="text-sm text-muted-foreground mt-1">
                {t("iosStandaloneHintBody")}
              </p>
            </div>
            <button
              onClick={handleHintDismiss}
              className="inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/10 transition-all shrink-0"
              aria-label={t("dismissAria")}
            >
              <X className="size-5" />
            </button>
          </div>
        </Card>
      </motion.div>
    );
  }

  // Other paths: standalone (Android or already-installed Shopping
  // PWA) or user dismissed the install prompt — show nothing.
  if (isStandalone || dismissed) {
    return null;
  }

  return (
    <AnimatePresence>
      {showPrompt && (
        <motion.div
          {...entrance}
          className="mb-6"
        >
          <Card className="p-4 border-success/30 bg-success/5">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-success/20 shrink-0">
                <Smartphone className="size-5 text-success" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="font-medium text-success-strong">{t("title")}</h3>
                <p className="text-sm text-muted-foreground mt-1">
                  {isIOS ? t("iosBody") : t("androidBody")}
                </p>
                <div className="flex flex-wrap gap-2 mt-3">
                  {/*
                    A real document load, not a client-side <Link>.

                    This prompt also renders on the dashboard, whose document
                    declares /manifest.json. Next does swap the <link rel=
                    "manifest"> on a client navigation, but the browser has
                    already decided what is installable for this document and
                    fired beforeinstallprompt for the main app — so installing
                    after a soft nav can hand back Tiedenwerk rather than the
                    shopping app, scoped to "/" instead of /einkaufen. Loading
                    the page properly means the install candidate is evaluated
                    against manifest-shopping.json from the start.
                  */}
                  <Button asChild variant="outline" size="sm" className="h-auto min-h-11 max-w-full whitespace-normal border-success/30 text-center hover:bg-success/10">
                    <a href="/einkaufen" onClick={markEinkaufenEntry}>
                      {isIOS ? (
                        <>
                          <ExternalLink className="size-4 mr-2" />
                          {t("iosOpen")}
                        </>
                      ) : (
                        <>
                          <ShoppingCart className="size-4 mr-2" />
                          {t("androidOpen")}
                        </>
                      )}
                    </a>
                  </Button>
                </div>
              </div>
              <button
                onClick={handleDismiss}
                className="inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/10 transition-all shrink-0"
                aria-label={t("dismissAria")}
              >
                <X className="size-5" />
              </button>
            </div>
          </Card>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
