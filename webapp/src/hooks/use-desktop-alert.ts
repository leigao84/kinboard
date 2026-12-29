"use client";

import { useEffect, useMemo, useState } from "react";
import { desktopBridge } from "@/lib/desktop-bridge";
import { desktopAlertSender, helloRetryDelay, supportsDesktopAlert } from "@/lib/desktop-alert";

type Send = (active: boolean) => Promise<void>;

/**
 * Holds a wall screen's display on while `active` — whether to hold it,
 * whatever the reason: a live safety alarm, its all clear, a ringing timer
 * (`desktopAlertHeld`, lib/desktop-alert.ts) — through the desktop app's
 * `alert`. Call it ONCE, from shell-extras.tsx, with the combined answer: a
 * second caller would send `alert(false)` when its own reason ended and drop
 * the lease while another reason was still live. In a
 * browser, or in an app without the "alert" capability, it does nothing.
 *
 * The app is greeted when an alarm starts, and greeted again with a backoff
 * while the hello fails (the page not verified yet, a slow start), for as
 * long as the alarm lasts. An app that answers without the capability is not
 * asked again.
 */
export function useDesktopAlert(active: boolean) {
  const [send, setSend] = useState<Send | null>(null);
  const [unsupported, setUnsupported] = useState(false);

  useEffect(() => {
    if (!active || send || unsupported) return;
    const bridge = desktopBridge();
    if (!bridge || typeof bridge.alert !== "function") return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const ask = (attempt: number) => {
      bridge
        .hello()
        .then((hello) => {
          if (cancelled) return;
          if (supportsDesktopAlert(hello)) setSend(() => (on: boolean) => bridge.alert!(on));
          else setUnsupported(true);
        })
        .catch(() => {
          if (!cancelled) retry = setTimeout(() => ask(attempt + 1), helloRetryDelay(attempt));
        });
    };
    ask(0);
    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, [active, send, unsupported]);

  const sender = useMemo(() => (send ? desktopAlertSender(send) : null), [send]);
  // Gone (or the app's answer changed): let go of the display.
  useEffect(() => () => sender?.dispose(), [sender]);

  useEffect(() => {
    sender?.set(active);
  }, [sender, active]);
}
