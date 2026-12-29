/**
 * A live smoke, leak, gas or CO alarm, or a ringing kitchen timer, switches a
 * wall screen's display on, at night too (the desktop app's display.rs, which
 * acts on a wall screen only, not in a window). Without it a 3 am alarm would
 * render on a dark panel: the night rules and presence switch the display off,
 * and only a touch would wake it.
 *
 * The page holds the display with the bridge's `alert(true)` while the safety
 * banner or its all clear is up, or a timer rings (as long as its tone
 * repeats, RING_FOR_MS in lib/timer-alarm.ts; not for a timer left
 * undismissed), and says `alert(false)` when all of that is over. The app
 * keeps the display on for a lease (ALERT_LEASE in display.rs, 90 s) from
 * each `alert(true)`, so the page renews it every DESKTOP_ALERT_RENEW_MS. A
 * page that dies mid-alarm cannot keep the display on all night: the lease
 * runs out and the night rules return. The app's watchdog reloads a dead page,
 * and the reloaded page asks again if the alarm is still going.
 *
 * Only an app whose hello lists DESKTOP_ALERT_CAPABILITY is asked. An older
 * app keeps its own rules. The hello is asked when an alarm starts, and asked
 * again with a backoff while it fails (helloRetryDelay). An `alert(true)` the
 * app refuses is sent again with the next renewal.
 */

export const DESKTOP_ALERT_CAPABILITY = "alert";
/** A third of the app's 90 s lease: two renewals can go missing. */
export const DESKTOP_ALERT_RENEW_MS = 30_000;

/**
 * How long to wait before asking a hello that failed again: 1 s, doubling,
 * at most 30 s. The app answers nothing until it has checked the page's
 * server (up to 10 s, VERIFY_WAIT in bridge.rs), so a first hello during an
 * alarm can fail, and the display must still be held once it can be.
 */
export function helloRetryDelay(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** attempt);
}

/**
 * Whether the page should hold the display on: a live safety alarm, the all
 * clear after it, or a timer ringing. The one place the reasons are combined,
 * so that one sender (useDesktopAlert, called once in shell-extras.tsx) speaks for
 * all of them: two senders would each say `alert(false)` when their own reason
 * ended and drop the lease while the other was still going.
 */
export function desktopAlertHeld(reasons: { safetyAlerts: number; allClear: boolean; timerRinging: boolean }): boolean {
  return reasons.safetyAlerts > 0 || reasons.allClear || reasons.timerRinging;
}

export function supportsDesktopAlert(hello: { capabilities?: unknown } | null | undefined): boolean {
  return Array.isArray(hello?.capabilities) && hello.capabilities.includes(DESKTOP_ALERT_CAPABILITY);
}

interface Timers {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
}

const realTimers: Timers = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
};

/**
 * Sends `alert(true)` on the way on and renews it, `alert(false)` once on the
 * way off. `dispose` lets go of the display if it holds it. The app's refusals
 * are logged, not thrown: the lease is the safety net either way.
 */
export function desktopAlertSender(send: (active: boolean) => Promise<unknown>, timers: Timers = realTimers) {
  let renewing: unknown = null;
  const say = (active: boolean) => {
    send(active).catch((error: unknown) => console.error("desktop alert:", error));
  };
  const stop = () => {
    if (renewing === null) return false;
    timers.clearInterval(renewing);
    renewing = null;
    return true;
  };
  return {
    set(active: boolean) {
      if (active) {
        if (renewing !== null) return;
        say(true);
        renewing = timers.setInterval(() => say(true), DESKTOP_ALERT_RENEW_MS);
      } else if (stop()) {
        say(false);
      }
    },
    dispose() {
      if (stop()) say(false);
    },
  };
}
