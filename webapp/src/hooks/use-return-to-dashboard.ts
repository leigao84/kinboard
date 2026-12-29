"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { forgetPages } from "@/lib/page-memory";

/**
 * Bring a wall display back to the dashboard after it has been left somewhere.
 *
 * The plan calls this "context switching with return logic", and the return
 * half is the part that makes the switching safe: a board that changes what it
 * shows is only tolerable if it also comes back on its own. Somebody looks up
 * a recipe, walks off, and the kitchen display sits on that recipe until the
 * next person notices — by which time the morning reminders it should have
 * been showing are hours stale.
 *
 * Only on kiosk devices. A phone is somebody's own screen and yanking it back
 * to a dashboard mid-read would be hostile; a wall panel belongs to the room.
 */

export interface ReturnToDashboardOptions {
  enabled: boolean;
  /** How long a page may sit untouched before the board goes home. */
  afterMs?: number;
}

/** Long enough to read a recipe through, short enough to be back before the next meal. */
const DEFAULT_RETURN_MS = 10 * 60 * 1000;

/**
 * Not from Home itself, and not from the setup wizard: a step can take longer
 * than ten minutes on another computer (the Google client), and what was typed
 * in it would be gone.
 */
const staysPut = (pathname: string) => pathname === "/" || pathname === "/setup" || pathname.startsWith("/setup/");

/** Any touch restarts the clock; passive listeners, so scrolling on a Raspberry Pi-class panel costs nothing. */
const TOUCHES = ["pointerdown", "keydown", "touchstart", "wheel"] as const;

/**
 * Goes out of a half filled form in Settings too: nobody comes back to a wall
 * to finish it. When the server has been updated meanwhile, the way Home is a
 * real page load, and a page with unsaved changes has the browser ask "Leave
 * site?" of an empty room, for good. So nothing is asked until somebody
 * touches the screen again (instrumentation-client.ts). The layout editor, the page that asks, has kept
 * its changes for this tab by then.
 */
function leaveUnasked(): void {
  window.__leaveUnasked = true;
  const back = () => {
    window.__leaveUnasked = false;
    for (const event of TOUCHES) window.removeEventListener(event, back);
  };
  for (const event of TOUCHES) window.addEventListener(event, back, { passive: true });
}

export function useReturnToDashboard({
  enabled,
  afterMs = DEFAULT_RETURN_MS,
}: ReturnToDashboardOptions): void {
  const router = useRouter();
  const pathname = usePathname();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!enabled || staysPut(pathname)) return;

    const go = () => {
      leaveUnasked();
      forgetPages();
      router.push("/");
    };

    const arm = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(go, afterMs);
    };

    // So the board never walks away from somebody mid-sentence.
    for (const event of TOUCHES) window.addEventListener(event, arm, { passive: true });
    arm();

    return () => {
      for (const event of TOUCHES) window.removeEventListener(event, arm);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [enabled, pathname, afterMs, router]);
}
