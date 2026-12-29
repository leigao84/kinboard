"use client";

import { useEffect, useEffectEvent, useState, useRef, useCallback } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useFamilyStore } from "@/stores/family-store";
import { useReportDeviceScreen } from "@/hooks/use-report-device-screen";
import {
  useUpdateDeviceLastSeen,
  useRestoreDeviceSession,
  useValidateStoredFamily,
} from "@/hooks/use-queries";
import { Button } from "@/components/ui/button";
import { Loader2, MonitorX, ServerOff } from "lucide-react";
import { forgetFamily, forgetOthersWaiting } from "@/lib/forget-family";
import { onFamilySessionRevoked } from "@/lib/db/family-token";
import { screenWasRemoved } from "@/lib/stored-family-check";
import { useSharedDemoHousehold } from "@/components/public-demo";
import { Skeleton } from "@/components/ui/skeleton";
import { useHydrated } from "@/hooks/use-browser-value";
import { BrandLogo } from "@/components/brand-logo";

// The dev fixtures (src/app/dev) are public outside production; the pages 404 in production.
const PUBLIC_PATHS = process.env.NODE_ENV === "production" ? ["/join"] : ["/join", "/dev/"];

// The shopping app works without the server, from the copy this device keeps.
const OFFLINE_PATH = "/einkaufen";
/** How long it waits for the server to confirm the stored family. */
const OFFLINE_CHECK_WAIT_MS = 3_000;

/**
 * Where to go after joining.
 *
 * Only same-origin absolute paths are honoured, and never "/join" itself. A
 * `next` that starts with "//" is protocol-relative — the browser reads
 * "//evil.example/x" as another origin — so anything the caller supplies is
 * checked rather than trusted, even though today it only ever comes from our
 * own redirect.
 */
export function safeNextPath(next: string | null | undefined): string {
  if (!next) return "/";
  if (!next.startsWith("/") || next.startsWith("//")) return "/";
  // A browser normalises backslashes, controls and dot segments before
  // navigation. Check the destination as it will actually be resolved.
  if (next.includes("\\") || /[\t\r\n]/.test(next)) return "/";
  const url = new URL(next, "https://tiedenwerk.invalid");
  if (url.pathname.startsWith("//") || url.pathname.startsWith("/join")) return "/";
  return url.pathname + url.search + url.hash;
}
const HEARTBEAT_INTERVAL = 60000; // Update last_seen every 60 seconds

interface AuthGuardProps {
  children: React.ReactNode;
}

export function AuthGuard({ children }: AuthGuardProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const t = useTranslations("common");
  const { family, device, clearSession } = useFamilyStore();
  // Zustand hydrates from cookies on the client: false in the server's render
  // and hydration, true from then on.
  const isHydrated = useHydrated();
  const [restoreAttempted, setRestoreAttempted] = useState(false);
  const updateLastSeen = useUpdateDeviceLastSeen();
  const restoreSession = useRestoreDeviceSession();
  const sharedDemo = useSharedDemoHousehold();
  const validateFamily = useValidateStoredFamily(family?.id, sharedDemo);
  const restoreAttemptedRef = useRef(false);
  const orphanHandledRef = useRef(false);
  const leavingDemo = useRef(false);

  // This device's session ended (removed in Settings, signed out, run out),
  // or its family is gone: say so, in the screen's language, with a way to
  // join again. It used to be an English toast about the session being
  // "reset on the server" and data that "may need to be re-imported", and an
  // immediate jump to the join page.
  const removed = !!family && screenWasRemoved(validateFamily.data);
  const demoEnded = sharedDemo && (removed || validateFamily.data === "signed-out");

  // Removed elsewhere: what this browser kept of the family goes at once, not
  // only when somebody taps Join. Not for "signed-out": that device is still
  // the family's.
  useEffect(() => {
    if (removed && !demoEnded) void forgetFamily({ keepWaiting: true });
  }, [removed, demoEnded]);
  useEffect(() => {
    if (family?.id) void forgetOthersWaiting(family.id);
  }, [family?.id]);

  // The token request is where a removed device first hears it; check the
  // family then rather than at the next five-minute recheck, during which
  // every query runs without a token and the screen shows an empty family.
  // An effect event, so the subscription is made once and still calls the
  // query's current refetch.
  const refetchValidate = useEffectEvent(() => {
    void validateFamily.refetch();
  });
  useEffect(() => onFamilySessionRevoked(() => refetchValidate()), []);

  // Stable restore function
  const attemptRestore = useCallback(async () => {
    if (restoreAttemptedRef.current) return;
    restoreAttemptedRef.current = true;

    try {
      const result = await restoreSession.mutateAsync();
      if (result) {
        console.log("Device session restored from hardware ID");
      }
    } catch {
      // No existing device found, user needs to join
      console.log("No existing device found for this hardware ID");
    } finally {
      setRestoreAttempted(true);
    }
  }, [restoreSession]);

  // If family already exists (from cookie), no need to restore: settled
  // during render, so the guard goes straight on to the page.
  if (isHydrated && family && !restoreAttempted) setRestoreAttempted(true);

  // Try to restore session from hardware ID if no family is set
  useEffect(() => {
    if (!isHydrated || family || leavingDemo.current) return;
    attemptRestore();
  }, [isHydrated, family, attemptRestore]);

  // The screen's size, beside the heartbeat: sent when it changes.
  useReportDeviceScreen(isHydrated ? device?.id : null);

  // The reset deletes the visitor's device while a cached family token
  // can still read the new sample rows. Confirm the session with the server
  // when a heartbeat finds no device. A failed request proves nothing.
  const heartbeat = useEffectEvent(() => {
    const id = device?.id;
    updateLastSeen.mutate(undefined, {
      onSuccess(row) {
        if (!sharedDemo || row !== null || useFamilyStore.getState().device?.id !== id) return;
        void validateFamily.refetch();
      },
    });
  });

  useEffect(() => {
    if (!isHydrated || !device?.id) return;
    heartbeat();
    const timer = setInterval(heartbeat, HEARTBEAT_INTERVAL);
    const onVisible = () => {
      if (document.visibilityState === "visible") heartbeat();
    };
    if (sharedDemo) document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [isHydrated, device?.id, sharedDemo]);

  useEffect(() => {
    // Wait for hydration and restore attempt to complete
    if (!isHydrated || !restoreAttempted || leavingDemo.current) return;

    const isPublicPath = PUBLIC_PATHS.some((path) => pathname.startsWith(path));

    if (demoEnded) {
      // The new household reuses the same id. Start a fresh document so
      // none of the previous household's queries or drafts survive the reset.
      // Joining still takes an explicit tap and the normal server-side checks.
      leavingDemo.current = true;
      void forgetFamily().then(() => {
        clearSession();
        window.location.replace(`/join?reset=demo&next=${encodeURIComponent(pathname)}`);
      });
      return;
    }

    // A stored family with no session cookie behind it (the browser lost
    // the cookie): forget the stored copy and go where a first visit goes;
    // the join page recognises this device by its hardware ID and offers to
    // sign it back in. A removed device (`removed`) is not handled here: it
    // gets its own screen, below, and stays on it until someone taps Join.
    // A check that could not tell (null) changes nothing.
    if (
      family &&
      validateFamily.data === "signed-out" &&
      !orphanHandledRef.current
    ) {
      orphanHandledRef.current = true;
      clearSession();
      router.replace("/join");
      return;
    }

    // If not authenticated and not on public path, redirect to join —
    // remembering where they were going.
    //
    // Without this, joining always landed on "/". Opening the installed
    // shopping app while signed out therefore walked /einkaufen -> /join ->
    // "/", leaving the user in the main dashboard inside the shopping app's
    // window — which reads as the shopping PWA routing to the main one.
    if (!family && !isPublicPath) {
      router.replace(`/join?next=${encodeURIComponent(pathname)}`);
    }

    // If authenticated and on join page, redirect — into the wizard if
    // onboarding hasn't completed, otherwise straight to the dashboard.
    // Routing to `/setup` (root) lets the wizard's own redirector pick
    // the first incomplete step.
    //
    // The `setup_completed === false` check (rather than `!family.setup_completed`)
    // means pre-1.0.10 stored families that lack the field default to
    // the dashboard, preserving the legacy behavior for upgraders.
    if (family && pathname === "/join") {
      const target =
        (family as { setup_completed?: boolean }).setup_completed === false
          ? "/setup"
          : safeNextPath(searchParams.get("next"));
      router.replace(target);
    }
  }, [family, pathname, searchParams, router, isHydrated, restoreAttempted, validateFamily.data, clearSession, demoEnded]);

  const isPublicPath = PUBLIC_PATHS.some((path) => pathname.startsWith(path));

  // In the shop, with the server out of reach, the check below gets no answer
  // at all, not even a refusal. The list opens without it then; the answer
  // still counts when it comes.
  const [checkOverdue, setCheckOverdue] = useState(false);
  const awaitingCheck = !!family && !validateFamily.isFetched && pathname.startsWith(OFFLINE_PATH);
  useEffect(() => {
    if (!awaitingCheck) return;
    const timer = setTimeout(() => setCheckOverdue(true), OFFLINE_CHECK_WAIT_MS);
    return () => clearTimeout(timer);
  }, [awaitingCheck]);

  // Do not mount protected pages before their session is ready.
  const isBlocked =
    // Still hydrating Zustand from cookies, or still restoring the device
    // session from the hardware ID.
    !isHydrated ||
    !restoreAttempted ||
    // Not authenticated on a protected path: the redirect to /join is in
    // flight, don't flash protected content in the meantime.
    (!family && !isPublicPath) ||
    // Block child rendering on protected paths until we've confirmed the
    // stored family still exists, OR while the orphan effect is racing
    // to clear the session. Without this, the dashboard mounts and fires
    // dozens of REST calls with a stale family_id before validateFamily
    // resolves, producing a wall of 409 FK-violation errors that don't
    // recover even after the redirect lands.
    (!!family &&
      !isPublicPath &&
      ((!validateFamily.isFetched && !(awaitingCheck && checkOverdue)) || removed || validateFamily.data === "signed-out"));

  if (!isBlocked) return <>{children}</>;

  if (removed && !demoEnded) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="max-w-sm w-full rounded-lg border border-border bg-card p-6 text-center space-y-3">
          <MonitorX className="size-8 mx-auto text-muted-foreground" aria-hidden />
          <h1 className="font-medium">{t("screenRemovedTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("screenRemovedBody")}</p>
          <Button
            onClick={() => {
              clearSession();
              router.replace("/join");
            }}
          >
            {t("screenRemovedJoin")}
          </Button>
        </div>
      </div>
    );
  }

  function recheck() {
    // Let attemptRestore run again — its ref guard is what makes it
    // one-shot, and a hung request left it latched on the failed try.
    restoreAttemptedRef.current = false;
    void attemptRestore();
    void validateFamily.refetch();
  }

  return <PendingSession onRecheck={recheck} />;
}

// The guard stays mounted on the welcome page and across navigations.
// Each continuous wait gets its own deadline and retry history. Time spent
// reading the welcome page must never trigger a false outage announcement.
function PendingSession({ onRecheck }: { onRecheck: () => void }) {
  const t = useTranslations("common");
  // If we're still in a blocking-loading state after this long, the
  // server is likely unreachable — show an explanation instead of a
  // spinner that never resolves (PostgREST or Postgres down, …).
  const [loadingDeadlinePassed, setLoadingDeadlinePassed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLoadingDeadlinePassed(true), 12000);
    return () => clearTimeout(timer);
  }, []);

  // How many times the unreachable screen has retried by itself. Drives the
  // backoff below and nothing else.
  const [recheckAttempt, setRecheckAttempt] = useState(0);

  // Keep the retry timer running through query updates, but always use
  // the latest session. The component unmounts as soon as the wait ends.
  const recheck = useEffectEvent(onRecheck);

  useEffect(() => {
    if (!loadingDeadlinePassed) return;

    // 30s, doubling to a 5 minute ceiling: quick enough to catch a stack
    // that came back a minute later, gentle enough not to hammer a server
    // that is still struggling through its own startup.
    const delay = Math.min(30000 * 2 ** recheckAttempt, 300000);
    const timer = setTimeout(() => {
      recheck();
      setRecheckAttempt((n) => n + 1);
    }, delay);

    return () => clearTimeout(timer);
  }, [loadingDeadlinePassed, recheckAttempt]);

  if (loadingDeadlinePassed) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="max-w-sm w-full rounded-lg border border-border bg-card p-6 text-center space-y-3">
          <ServerOff className="size-8 mx-auto text-muted-foreground" aria-hidden />
          <h1 className="font-medium">{t("serverUnreachableTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("serverUnreachableBody")}</p>
          <Button onClick={() => window.location.reload()}>
            {t("serverUnreachableRetry")}
          </Button>
          {/* Say so, rather than letting the screen look inert: whoever
              does eventually walk past should be able to tell the display
              is still trying, and not have to guess whether tapping is
              the only thing that will help. */}
          <p
            className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground"
            aria-live="polite"
          >
            <Loader2 className="size-3 animate-spin" aria-hidden />
            {t("serverUnreachableAutoRetry")}
          </p>
        </div>
      </div>
    );
  }

  // A blank screen with one 24px spinner was the entire first paint of a
  // wall display while data loaded — no clock, no layout, no branding, and on
  // a slow self-hosted stack it could sit there for seconds (audit KB-39).
  // The shell that follows is the dashboard's actual shape, so the page grows
  // into it rather than replacing it.
  return (
    <div className="min-h-screen bg-background" aria-busy="true" aria-live="polite">
      <div className="page-gradient pointer-events-none fixed inset-0 z-0" />
      <div className="relative z-10 flex min-h-screen flex-col p-4 md:p-6 lg:p-8">
        <span className="sr-only">{t("loading")}</span>

        {/* The brand mark while loading. Out of the flow, top left, so the
            skeleton below keeps the dashboard's exact shape and nothing
            moves when the real page replaces it. */}
        <div className="pointer-events-none absolute left-4 top-4 md:left-6 md:top-6 lg:left-8 lg:top-8" aria-hidden="true">
          <BrandLogo variant="mark" alt="" className="size-10" />
        </div>

        {/* Clock block — the hero the dashboard opens on */}
        <section className="flex flex-1 flex-col items-center justify-center">
          <Skeleton className="h-[96px] w-[280px] rounded-2xl md:h-[130px] md:w-[420px]" />
          <Skeleton className="mt-4 h-4 w-48" />
          <div className="mt-10 flex items-center gap-4 md:gap-6">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex flex-col items-center gap-2">
                <Skeleton className="size-16 rounded-full" />
                <Skeleton className="h-3 w-12" />
              </div>
            ))}
          </div>
        </section>

        {/* Widget grid — same columns *and the same width* as the real one, so
            nothing jumps. It carried `w-[min(96vw,2200px)]`, which measures the
            window while this wrapper measures `100vw - 32px`; below 800px the
            skeleton therefore ran out under the right-hand padding. Once the
            real grid stopped doing that, the two disagreed and the cards
            visibly shifted the moment loading finished — the jump this
            skeleton exists to prevent. */}
        <section className="mt-auto grid w-full max-w-[2200px] grid-cols-1 gap-4 sm:grid-cols-2 md:gap-6 lg:grid-cols-4 portrait:lg:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-48 rounded-2xl" />
          ))}
        </section>
      </div>
    </div>
  );
}
