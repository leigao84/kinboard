"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { usePWA } from "@/hooks/use-pwa";
import { useIdleTimeout } from "@/hooks/use-idle-timeout";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Download, RefreshCw } from "lucide-react";
import { hasUnsavedWork } from "@/lib/unsaved-work";

/**
 * How long the device has to go untouched before a pending update installs
 * itself. Long enough that it never interrupts someone mid-task on a phone,
 * short enough that the kitchen panel is never more than a few minutes of
 * quiet away from the current build.
 */
const UPDATE_IDLE_DELAY_MS = 5 * 60 * 1000;

/**
 * Applying an update reloads the page, and the reload is what clears the
 * "update available" flag. If an update ever fails to take — a worker that
 * won't hand over, a cache serving the old build back — the flag returns and
 * the kiosk would reload itself every five minutes, forever. Remembering the
 * last automatic attempt across the reload caps that at roughly two an hour
 * while still letting a genuine later update through; the manual "Refresh"
 * action is never gated by it.
 */
const AUTO_UPDATE_COOLDOWN_MS = 30 * 60 * 1000;
const AUTO_UPDATE_MARKER_KEY = "pwa-auto-update-last-attempt";

/** While work in progress holds the automatic update back, how often to look again. */
const UNSAVED_RECHECK_MS = 60 * 1000;

/**
 * PWA Provider component that handles service worker registration
 * and shows update/install prompts
 */
export function PWAProvider({ children }: { children: React.ReactNode }) {
  const t = useTranslations("components.pwa");
  const { isUpdateAvailable, updateServiceWorker, isInstallable, promptInstall } = usePWA();

  // Why an idle timer of our own rather than the screensaver's idle state:
  // that state lives in ShellExtras (components/shell-extras.tsx), beside this
  // and fetched later, not above it — and it wouldn't be enough
  // anyway, because the screensaver deliberately never activates on phones,
  // on handheld-width screens, or when the family has set the timeout to
  // "off". Those devices still need to leave a stale build behind. This is
  // the same hook the screensaver is built on, just with a longer fuse.
  const { isIdle } = useIdleTimeout({ timeout: UPDATE_IDLE_DELAY_MS });

  // A persistent toast can cover the last meal on a phone. Dismissing it
  // only clears the notice. The idle update remains armed.
  useEffect(() => {
    if (!isUpdateAvailable) return;
    const id = toast(t("updateTitle"), {
      id: "pwa-update",
      description: t("updateDescriptionAuto"),
      duration: 12000,
      closeButton: true,
      action: {
        label: t("updateAction"),
        onClick: updateServiceWorker,
      },
      icon: <RefreshCw className="size-4" aria-hidden="true" />,
    });
    return () => { toast.dismiss(id); };
  }, [isUpdateAvailable, updateServiceWorker, t]);

  // Apply the update unattended.
  //
  // The wall display often has nobody there to press "Refresh".
  // Wait for idle so the update also leaves active phones alone.
  //
  // Not over work in progress: an open dialog, a half-written note or a
  // typed task title (lib/unsaved-work.ts) would be lost to the reload, so
  // it waits and looks again every minute while the device stays idle.
  const hasAppliedRef = useRef(false);
  useEffect(() => {
    if (!isUpdateAvailable || !isIdle || hasAppliedRef.current) return;

    /** True when there is nothing more to do; false to look again later (work in progress, or in the cooldown). */
    const tryApply = () => {
      if (hasUnsavedWork(document)) return false;
      try {
        const lastAttempt = Number(localStorage.getItem(AUTO_UPDATE_MARKER_KEY) ?? 0);
        // Again later, not never: a second deploy within the half hour finds a
        // wall screen idle, and it stays idle, so nothing else would ask again.
        if (Date.now() - lastAttempt < AUTO_UPDATE_COOLDOWN_MS) return false;
        localStorage.setItem(AUTO_UPDATE_MARKER_KEY, String(Date.now()));
      } catch {
        // Without persistent storage we cannot cap a reload loop. The
        // manual refresh button still works.
        return true;
      }
      hasAppliedRef.current = true;
      updateServiceWorker();
      return true;
    };
    if (tryApply()) return;
    const id = setInterval(() => {
      if (tryApply()) clearInterval(id);
    }, UNSAVED_RECHECK_MS);
    return () => clearInterval(id);
  }, [isUpdateAvailable, isIdle, updateServiceWorker]);

  // Show install toast after a delay (only on first visit)
  useEffect(() => {
    if (!isInstallable) return;

    // Check if we've already shown the prompt
    try {
      if (localStorage.getItem("pwa-install-prompt-shown")) return;
    } catch {
      return;
    }

    // Show after 30 seconds
    const timer = setTimeout(() => {
      toast(t("installTitle"), {
        description: t("installDescription"),
        duration: 10000,
        action: {
          label: t("installAction"),
          onClick: async () => {
            await promptInstall();
          },
        },
        icon: <Download className="size-4" />,
      });
      try {
        localStorage.setItem("pwa-install-prompt-shown", "true");
      } catch { /* Storage access can change while the page is open. */ }
    }, 30000);

    return () => clearTimeout(timer);
  }, [isInstallable, promptInstall, t]);

  return <>{children}</>;
}

/**
 * Install button component for settings page
 */
export function InstallButton() {
  const t = useTranslations("components.pwa");
  const { isInstallable, isInstalled, promptInstall } = usePWA();

  if (isInstalled) {
    return (
      <Button variant="outline" disabled className="gap-2">
        <Download className="size-4" />
        {t("alreadyInstalled")}
      </Button>
    );
  }

  if (!isInstallable) {
    return null;
  }

  return (
    <Button onClick={promptInstall} className="gap-2">
      <Download className="size-4" />
      {t("installButton")}
    </Button>
  );
}
