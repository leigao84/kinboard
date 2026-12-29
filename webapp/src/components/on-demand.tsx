"use client";

import { useEffect, useSyncExternalStore, type ComponentType } from "react";
import { useHomeAssistantStatus } from "@/hooks/use-home-assistant";
import { useIsHandheld } from "@/hooks/use-is-handheld";
import { usePendingAssistantActions } from "@/hooks/use-assistant-actions";
import { OnDemandModule } from "@/lib/on-demand";
import { useAssistantActionNotices } from "@/stores/assistant-action-notices";
import { useFamilyStore } from "@/stores/family-store";

/**
 * The shell's parts that are not in the first load (lib/on-demand.ts says how
 * they are fetched, and why not with next/dynamic). Import them from here;
 * a static import of the real component anywhere in the layout puts its code
 * back on every page (e2e/first-load-imports.spec.ts).
 *
 * What has to be there the moment it is needed stays in the first load: the
 * safety banner itself and the ringing timer.
 */
const screensaver = new OnDemandModule(() => import("@/components/screensaver").then((m) => m.Screensaver));
const cameraTakeover = new OnDemandModule(() => import("@/components/camera-takeover").then((m) => m.CameraTakeover));
const assistantPrompt = new OnDemandModule(() =>
  import("@/components/assistant-action-prompt").then((m) => m.AssistantActionPrompt),
);
// Opened from the safety banner too: a sheet that cannot load must not take an alarm off the screen for a reload.
const entityDetailSheet = new OnDemandModule(
  () => import("@/components/home-assistant/entity-detail-sheet").then((m) => m.EntityDetailSheet),
  { reloadWhenGone: false },
);

// The overview of pages is there without its live lines, so a miss is no reason to reload.
const navNote = new OnDemandModule(() => import("@/components/nav-notes").then((m) => m.NavNote), { reloadWhenGone: false });

// The forecast behind a tap on the weather: drawn closed with the widget, so its code is there by the time of a tap.
const weatherModal = new OnDemandModule(() => import("@/components/widgets/weather-modal").then((m) => m.WeatherModal), {
  reloadWhenGone: false,
});

/**
 * The rest of the shell, wanted from the first moment on: it is fetched while
 * the sign-in is being checked, instead of standing between the page and its
 * first load.
 */
const shellExtras = new OnDemandModule(() => import("@/components/shell-extras").then((m) => m.ShellExtras));
// For "Page not found", which Next has ready on every page: imported there, the bars would be in every first load.
const withNavigation = new OnDemandModule(() => import("@/components/with-navigation").then((m) => m.WithNavigation), {
  reloadWhenGone: false,
});

const nothing = () => null;

/** The component once it is loaded; while `wanted`, it is being fetched. */
function useOnDemand<T>(module: OnDemandModule<T>, wanted: boolean): T | null {
  const loaded = useSyncExternalStore(module.subscribe, module.get, nothing);
  const missing = wanted && !loaded;
  useEffect(() => (missing ? module.need() : undefined), [module, missing]);
  return loaded;
}

/** `Waiting` is drawn until the component is loaded; without one, nothing is. */
export function onDemand<P extends object>(module: OnDemandModule<ComponentType<P>>, Waiting?: ComponentType<P>) {
  return function OnDemand(props: P) {
    const Loaded = useOnDemand(module, true);
    if (Loaded) return <Loaded {...props} />;
    return Waiting ? <Waiting {...props} /> : null;
  };
}

export const Screensaver = onDemand(screensaver);
export const CameraTakeover = onDemand(cameraTakeover);
export const EntityDetailSheet = onDemand(entityDetailSheet);
export const NavNote = onDemand(navNote);
export const WeatherModal = onDemand(weatherModal);
export const ShellExtras = onDemand(shellExtras);
export const WithNavigation = onDemand(withNavigation);
const AssistantPrompt = onDemand(assistantPrompt);

/**
 * `wanted`, once the screensaver can be drawn. Until then the page stays as
 * it is, navigation included, rather than lose its bars to nothing.
 */
export function useScreensaverReady(wanted: boolean): boolean {
  return useOnDemand(screensaver, wanted) !== null && wanted;
}

/** Fetched when there is a request to answer or an outcome to read, or before that by the preload. */
export function AssistantActionPrompt() {
  const pending = usePendingAssistantActions().length;
  const notices = useAssistantActionNotices((s) => s.notices.length);
  return pending + notices > 0 ? <AssistantPrompt /> : null;
}

function whenIdle(run: () => void): () => void {
  // Safari has no requestIdleCallback.
  if (typeof window.requestIdleCallback !== "function") {
    const id = setTimeout(run, 2_000);
    return () => clearTimeout(id);
  }
  const id = window.requestIdleCallback(run, { timeout: 5_000 });
  return () => window.cancelIdleCallback(id);
}

export function usePreload(module: OnDemandModule<unknown>, wanted: boolean) {
  useEffect(() => {
    if (!wanted) return;
    let stop: (() => void) | undefined;
    const cancel = whenIdle(() => {
      stop = module.preload();
    });
    return () => {
      cancel();
      stop?.();
    };
  }, [module, wanted]);
}

/**
 * Brings the parts above into memory once the page is up and idle, so they
 * appear at once, without a network, and on a screen whose build has since
 * been replaced on the server. Not the screensaver on a phone, which never
 * shows it by itself, and no detail sheet without Home Assistant.
 */
export function OnDemandPreload() {
  const { device } = useFamilyStore();
  const handheld = useIsHandheld();
  const { data: homeAssistant } = useHomeAssistantStatus();
  const joined = !!device;
  usePreload(assistantPrompt, joined);
  usePreload(cameraTakeover, joined);
  usePreload(navNote, joined);
  usePreload(screensaver, joined && (!handheld || !!device?.is_kiosk));
  usePreload(entityDetailSheet, joined && !!homeAssistant?.url);
  return null;
}
