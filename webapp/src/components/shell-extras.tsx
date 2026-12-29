"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { AnimatePresence } from "framer-motion";
import { usePathname } from "next/navigation";
import { useIdleTimeout } from "@/hooks/use-idle-timeout";
import { useReturnToDashboard } from "@/hooks/use-return-to-dashboard";
import { useIsHandheld } from "@/hooks/use-is-handheld";
import { useScreensaverSettings } from "@/hooks/use-screensaver-settings";
import { usePresence } from "@/hooks/use-presence";
import { useTimerAlarms } from "@/hooks/use-timers";
import { useTakeoverMessage } from "@/hooks/use-messages";
import { useCameraTakeover } from "@/hooks/use-camera-takeover";
import { useCameras } from "@/hooks/use-cameras";
import { takeoverCamera } from "@/lib/camera-takeover";
import { useFamilyStore } from "@/stores/family-store";
import { AssistantActionPrompt, CameraTakeover, OnDemandPreload, Screensaver, useScreensaverReady } from "@/components/on-demand";
import { useLayoutDefaults, useLayouts, useOwnDeviceLayout } from "@/hooks/use-layouts";
import { DesktopBridgeProvider } from "@/components/desktop-bridge-provider";
import { KeyboardShortcutsDialog } from "@/components/keyboard-shortcuts-dialog";
import { WhatsNewNotice } from "@/components/whats-new-notice";
import { isSafetyBannerSkipPath, isScreensaverSkipPath } from "@/lib/shell-paths";
import { previewLayoutOf, screensaverAllowed, SCREENSAVER_PREVIEW_EVENT, wakesScreen, type PreviewLayout } from "@/lib/screensaver-gate";
import { cookingHeld, subscribeCookingHold } from "@/lib/cooking-hold";
import { slideshowHeld, subscribeSlideshowHold } from "@/lib/slideshow-hold";
import { promptShownOn } from "@/lib/home/action-prompt";
import { usePendingAssistantActions } from "@/hooks/use-assistant-actions";
import { useAssistantActionNotices } from "@/stores/assistant-action-notices";
import { SafetyUnwatchedOnScreensaver } from "@/components/home-assistant/safety-banner";
import { useSafetyAlerts, useSafetyAllClear } from "@/hooks/use-safety-alerts";
import { useDesktopAlert } from "@/hooks/use-desktop-alert";
import { desktopAlertHeld } from "@/lib/desktop-alert";

/**
 * What the shell does besides drawing the page: the screensaver and what holds
 * it off, a camera or an assistant's question over the page, the desktop app's
 * window, the keyboard help, the note after an update. Fetched right after the
 * first load (components/on-demand.tsx), so a phone in a shop has its list
 * before any of this arrives.
 *
 * Mounted once, for the life of the app, on every page.
 */
export function ShellExtras() {
  return (
    <>
      <WhatsNewNotice />
      <DesktopBridgeProvider />
      <ScreenKeeper />
      <KeyboardShortcutsDialog />
    </>
  );
}

/**
 * Keeps the three queries a screensaver resolves its layout from loaded while
 * the screen is awake, so an activation finds them answered: the screensaver
 * is mounted only while idle, and starting them then left a moment in which a
 * kiosk with a layout had nothing to draw (and, before that was gated, drew
 * the built-in screensaver first). Three small rows, kept fresh by the change
 * feed.
 */
function LayoutQueriesWarm() {
  useLayouts();
  useLayoutDefaults();
  useOwnDeviceLayout();
  return null;
}

/** The screensaver, on idle on any page but those that skip it, and what holds it off or shows over the page. */
function ScreenKeeper() {
  // `presenceControlMode` is deliberately not read here. Its other value,
  // 'display_power', would mean cutting power to the panel — which no browser
  // API can do (Wake Lock keeps a screen awake, it cannot sleep one), and
  // which the kiosk's own presence-sensor service already handles over D-Bus
  // on its own timer. The settings page now says so rather than offering a
  // choice that lands nowhere; see types/screensaver.ts for the full note.
  const { screensaverTimeout, presenceTimeout } = useScreensaverSettings();
  const { device } = useFamilyStore();
  const hasPresenceSensor = device?.has_presence_sensor ?? false;
  const presence = usePresence();
  const pathname = usePathname();
  // An assistant waiting for someone to allow a door or an alarm (RFC-011
  // §4.3). Not on /join: no session there, and it would poll into 401s.
  const pendingAssistantActions = usePendingAssistantActions(promptShownOn(pathname, !!device)).length;
  // …and the outcome of one that was allowed, until someone has read it.
  const assistantActionNotices = useAssistantActionNotices((s) => s.notices.length);

  const timeoutMs = screensaverTimeout > 0 ? screensaverTimeout * 1000 : Infinity;
  const presenceTimeoutMs = presenceTimeout * 1000;

  const { isIdle } = useIdleTimeout({
    timeout: timeoutMs,
    presenceDetected: presence.detected,
    presenceEnabled: hasPresenceSensor && !presence.stale,
    presenceTimeout: presenceTimeoutMs,
  });

  // A preview asked for from Settings -> Screensaver: show the
  // screensaver now instead of after the idle timeout. It bypasses the
  // gate below on purpose — a person standing at this screen asked to
  // see it, on whatever page and whatever screen this is — and it ends
  // at the next touch or key, the way waking from the real one does.
  // The layout editor's preview brings the layout it is editing along.
  const [preview, setPreview] = useState<false | { layout: PreviewLayout | null }>(false);
  useEffect(() => {
    const onPreview = (e: Event) => setPreview({ layout: previewLayoutOf(e) });
    window.addEventListener(SCREENSAVER_PREVIEW_EVENT, onPreview);
    return () => window.removeEventListener(SCREENSAVER_PREVIEW_EVENT, onPreview);
  }, []);
  useEffect(() => {
    if (!preview) return;
    // Ends the way waking from the real one does: not on a news item, a creature, or with a modal open.
    const end = (e: Event) => {
      if (wakesScreen(e)) setPreview(false);
    };
    const events = ["pointerdown", "keydown", "touchstart"];
    events.forEach((event) => window.addEventListener(event, end, { passive: true }));
    return () => {
      events.forEach((event) => window.removeEventListener(event, end));
    };
  }, [preview]);

  // Which routes skip the screensaver. This read window.location.pathname once
  // in a mount-only effect, so it never updated on a client-side navigation —
  // whatever route happened to load first decided it for the whole session.
  // usePathname re-renders on every navigation, which is the point.
  // A wall panel left on a sub-page finds its own way home. Kiosk only: a
  // phone is somebody's own screen, and pulling it back mid-read is hostile.
  // Paused while an assistant request waits, so a panel never walks away
  // from somebody typing the PIN.
  // Nor from a Diashow somebody started (lib/slideshow-hold.ts), nor from a
  // recipe somebody is cooking from (lib/cooking-hold.ts).
  const slideshow = useSyncExternalStore(subscribeSlideshowHold, slideshowHeld, () => false);
  const cooking = useSyncExternalStore(subscribeCookingHold, cookingHeld, () => false);
  useReturnToDashboard({ enabled: (device?.is_kiosk ?? false) && pendingAssistantActions === 0 && !slideshow && !cooking });

  const skipScreensaver = isScreensaverSkipPath(pathname);

  // A smoke, leak, gas or CO detector going off (hooks/use-safety-alerts.ts).
  // It goes off precisely when nobody is looking at the board, so like a
  // ringing timer it holds the screensaver off — and closes it if it is up —
  // and the banner (SafetyBannerSlot) is on top of whatever page the screen
  // was on. Mounted here for the life of the app, which keeps the family's
  // poll running while the screensaver is up. Every page but join and setup:
  // Settings and a game skip the screensaver, not the alarm.
  const safety = useSafetyAlerts({ enabled: !isSafetyBannerSkipPath(pathname), feedAllClear: true });
  // And the calm "all clear" that follows the last one stopping, for two
  // minutes: the screensaver does not come back over it.
  const { allClear } = useSafetyAllClear();
  // The idle timer is right about idleness and wrong about what idleness
  // means while an alarm is going: every preset (3-15 min) outlasts the
  // default 120s screensaver timeout, so the ordinary case was tap a preset,
  // walk away, and have the alarm ring behind a photo slideshow nobody sees.
  // A ringing timer holds the screensaver off until it's dismissed.
  // `ringing` is the narrower one, the window the tone repeats in: it, not
  // `finished`, holds a desktop display on (below).
  const { finished: timerFinished, ringing: timerRinging } = useTimerAlarms();

  // In the desktop app, a wall screen's display stays on for all three — an
  // alarm, its all clear, a ringing timer — at night too: an alarm on a dark
  // panel is no alarm (lib/desktop-alert.ts). The one sender: the reasons are
  // combined here, never held by a hook each.
  useDesktopAlert(desktopAlertHeld({ safetyAlerts: safety.alerts.length, allClear: !!allClear, timerRinging }));

  // The screensaver is a wall-display feature: a full-bleed photo canvas
  // with an overlaid clock and widgets, laid out for a landscape panel.
  // On a phone it renders distorted, and it has no purpose there anyway —
  // a phone locks itself and lives in a pocket. So it simply doesn't
  // activate on handheld-width screens.
  //
  // `is_kiosk` overrides the check: a device explicitly configured as a
  // kiosk should keep its screensaver even on a small panel, which is the
  // one case where a narrow viewport really is a permanent display.
  const isHandheld = useIsHandheld();
  const suppressForViewport = isHandheld && !(device?.is_kiosk ?? false);

  // The screensaver is right about idleness and wrong about what idleness
  // means while somebody is being told something. A message arrives precisely
  // when nobody is standing at the board, so without this it is delivered
  // underneath a photo slideshow — which is how the timer alarm shipped until
  // the whole-branch review caught it.
  const takeoverMessage = useTakeoverMessage();
  // A camera put on the wall because the doorbell rang (#335). Like a
  // message, it arrives precisely when nobody is at the board, so it holds
  // the screensaver off; and it sits above the page, wherever the screen is.
  // Closing it is this screen's business: the next call (a new start) shows
  // again.
  const cameraTakeover = useCameraTakeover();
  const [closedCameraStart, setClosedCameraStart] = useState<string | null>(null);
  const shownTakeover =
    cameraTakeover && cameraTakeover.started_at !== closedCameraStart ? cameraTakeover : null;
  // The camera it names, if it is still set up and enabled. Only that holds
  // the screensaver: a takeover for a camera removed since the call puts
  // nothing on screen, so it must not keep the screen awake either. The
  // camera list is only fetched while there is a takeover to resolve.
  const { cameras } = useCameras({ enabled: !!shownTakeover });
  const shownCamera = takeoverCamera(shownTakeover, cameras);

  // Hide nav bars during screensaver to save GPU (backdrop-blur is expensive on ARM)
  // And an assistant request waiting for a person must not sit under it either.
  const wantScreensaver = !!preview || screensaverAllowed({
    isIdle,
    skipPath: skipScreensaver,
    handheld: suppressForViewport,
    ringingTimer: timerFinished,
    takeoverMessage: !!takeoverMessage,
    pendingAssistantActions,
    assistantActionNotices,
    cameraTakeover: !!shownCamera,
    safetyAlert: safety.alerts.length > 0,
    safetyAllClear: !!allClear,
    slideshow,
    cooking,
  });
  // Its code comes after the first load (components/on-demand.tsx).
  const showScreensaver = useScreensaverReady(wantScreensaver);
  useEffect(() => {
    if (showScreensaver) {
      document.documentElement.setAttribute("data-screensaver", "true");
    } else {
      document.documentElement.removeAttribute("data-screensaver");
    }
    return () => document.documentElement.removeAttribute("data-screensaver");
  }, [showScreensaver]);

  return (
    <>
      <OnDemandPreload />
      {device && screensaverTimeout > 0 && <LayoutQueriesWarm />}
      {promptShownOn(pathname, !!device) && <AssistantActionPrompt />}
      {shownTakeover && shownCamera && (
        <CameraTakeover
          camera={shownCamera}
          onClose={() => setClosedCameraStart(shownTakeover.started_at)}
        />
      )}
      <AnimatePresence>
        {showScreensaver && <Screensaver key="screensaver" previewLayout={preview ? preview.layout : null} />}
      </AnimatePresence>
      {showScreensaver && !preview && <SafetyUnwatchedOnScreensaver />}
    </>
  );
}
