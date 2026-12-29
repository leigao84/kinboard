"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { useState, useEffect, type ReactNode } from "react";
import { toast, Toaster } from "sonner";
import { useTranslations } from "next-intl";
import { useRealtimeSync } from "@/hooks/use-realtime";
import { ShellExtras } from "@/components/on-demand";
import { AppQueryClient } from "@/lib/app-query-client";
import { AuthGuard } from "@/components/auth-guard";
import { RestoreReportDialog } from "@/components/restore-report-dialog";
import { clearUnlock, isSettingsPath } from "@/lib/pin-session";
import { PWAProvider } from "@/components/pwa-provider";
import { KioskProvider } from "@/components/kiosk-provider";
import { MotionProvider } from "@/components/motion-provider";
import { useOfflineQueueAutoSync } from "@/hooks/use-offline-queue";
import { TimerAlarm } from "@/components/timer-alarm";
import { TimerBanner } from "@/components/timer-banner";
import { ThemeSettingsProvider } from "@/components/theme-settings-provider";
import { usePathname } from "next/navigation";
import { ShellChrome } from "@/components/shell-chrome";
import { RealtimeStatusPill } from "@/components/realtime-status-pill";
import { PageShell } from "@/components/page-shell";
import { ErrorBoundary } from "@/components/error-boundary";
import { isSafetyBannerSkipPath } from "@/lib/shell-paths";
import { SafetyBanner } from "@/components/home-assistant/safety-banner";
import { FAMILY_STORE_COOKIE, LEGACY_FAMILY_STORE_COOKIES, getCookie, setCookie } from "@/lib/family-store-cookie";

// Migrate localStorage to cookies for cross-PWA sharing. That old copy is
// still keyed `family-calendar-storage` in localStorage; the cookie it moves
// to has the current name, and one under the old cookie name counts as
// already moved (lib/family-store-cookie.ts reads it; until 2.0).
function useMigrateStorage() {
  useEffect(() => {
    const STORAGE_KEY = "family-calendar-storage";
    const MIGRATION_KEY = "family-calendar-migrated-to-cookies";

    // Only migrate once
    if (typeof window === "undefined") return;
    if (localStorage.getItem(MIGRATION_KEY)) return;

    // Check if there's data in localStorage but not in cookies
    const localData = localStorage.getItem(STORAGE_KEY);
    const cookieData =
      getCookie(FAMILY_STORE_COOKIE) ?? LEGACY_FAMILY_STORE_COOKIES.map((n) => getCookie(n)).find((v) => v !== null) ?? null;

    if (localData && !cookieData) {
      // Migrate localStorage to cookies
      setCookie(FAMILY_STORE_COOKIE, localData);
      console.log("Migrated family-calendar storage from localStorage to cookies");
    }

    // Mark migration as complete
    localStorage.setItem(MIGRATION_KEY, "true");
  }, []);
}

// Component to enable realtime subscriptions
function RealtimeProvider({ children }: { children: ReactNode }) {
  useRealtimeSync();
  return <>{children}</>;
}

// Component to handle storage migration
function StorageMigration({ children }: { children: ReactNode }) {
  useMigrateStorage();
  return <>{children}</>;
}

/*
  Ends a settings unlock the moment the board leaves Settings.

  This cannot live in `PinGuard`: the guard is rendered by the settings layout,
  so it has already unmounted by the time the path changes and never observes
  the transition. Clearing from its unmount cleanup would work in production and
  misfire in development, where StrictMode mounts, unmounts and remounts — the
  unlock would be dropped immediately after being granted.

  This component is mounted for the life of the app, so it sees the path both
  before and after. It runs on every route change and does nothing on the ones
  that stay inside Settings, so moving between sub-pages does not re-prompt.
*/
function SettingsUnlockReaper() {
  const pathname = usePathname();
  useEffect(() => {
    if (!isSettingsPath(pathname)) clearUnlock();
  }, [pathname]);
  return null;
}

/**
 * The live safety banner, above every page but join and setup (Settings,
 * games and the shopping app included): it is what a screen woken by a
 * detector shows, and what somebody busy in Settings must not miss.
 */
function SafetyBannerSlot() {
  const pathname = usePathname();
  return isSafetyBannerSkipPath(pathname) ? null : <SafetyBanner />;
}

/**
 * What stays in sight above every page: an alarm, and under it a timer that
 * has run out. Both over a dialog and its dimming overlay (z-50).
 */
function TopBanners() {
  return (
    <div className="sticky z-[60]" style={{ top: "var(--safe-top, 0px)" }}>
      <SafetyBannerSlot />
      <TimerBanner />
    </div>
  );
}

/** Sends shopping changes made offline, on whatever page the app opens. */
function OfflineQueueSync() {
  useOfflineQueueAutoSync();
  return null;
}

export function Providers({ children }: { children: ReactNode }) {
  const common = useTranslations("common");
  const [queryClient] = useState(
    () =>
      // One toast however many saves were refused or failed.
      new AppQueryClient(
        () => toast.error(common("settingsNotReadToast"), { id: "setting-not-read" }),
        () => toast.error(common("saveFailedToast"), { id: "save-failed" }),
      )
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider
        attribute="class"
        defaultTheme="dark"
        enableSystem
        disableTransitionOnChange
      >
        <MotionProvider>
          {/* Above the bottom navigation and a floating button, not on them (--toast-bottom, globals.css).
              Sonner's own 16/24px put the stack over the nav, so a toast took the tap meant for a tab or the bell. */}
          <Toaster
            position="bottom-right"
            toastOptions={{ closeButtonAriaLabel: common("close") }}
            richColors
            offset={{ bottom: "var(--toast-bottom)" }}
            mobileOffset={{ bottom: "var(--toast-bottom)" }}
          />
          <RestoreReportDialog />
          <SettingsUnlockReaper />
          <StorageMigration>
            <AuthGuard>
              <ThemeSettingsProvider>
                <KioskProvider>
                  <PWAProvider>
                    <RealtimeProvider>
                      <ErrorBoundary>
                        <PageShell top={<TopBanners />}>
                          {children}
                        </PageShell>
                        <ShellChrome />
                        <RealtimeStatusPill />
                        <TimerAlarm />
                        <OfflineQueueSync />
                        <ShellExtras />
                      </ErrorBoundary>
                    </RealtimeProvider>
                  </PWAProvider>
                </KioskProvider>
              </ThemeSettingsProvider>
            </AuthGuard>
          </StorageMigration>
        </MotionProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
