"use client";

import { useSetting, useUpdateSetting } from "./use-queries";
import type { ScreensaverSettings } from "@/types/screensaver";
import { DEFAULT_SCREENSAVER_SETTINGS } from "@/types/screensaver";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { ANNOUNCE_FAILURE } from "@/lib/app-query-client";

/**
 * Hook to get screensaver settings for the current family
 */
export function useScreensaverSettings() {
  const query = useSetting<ScreensaverSettings>(
    SETTINGS_KEYS.screensaver,
    DEFAULT_SCREENSAVER_SETTINGS
  );
  const { data: settings, isLoading } = query;

  return {
    /** The read itself, for the page that saves the whole value (SettingsLoadGate). */
    query,
    isLoading,
    screensaverTimeout: settings?.screensaverTimeout ?? DEFAULT_SCREENSAVER_SETTINGS.screensaverTimeout,
    presenceTimeout: settings?.presenceTimeout ?? DEFAULT_SCREENSAVER_SETTINGS.presenceTimeout,
    presenceControlMode: settings?.presenceControlMode ?? DEFAULT_SCREENSAVER_SETTINGS.presenceControlMode,
    photoRotationInterval: settings?.photoRotationInterval ?? DEFAULT_SCREENSAVER_SETTINGS.photoRotationInterval,
    settings: settings ?? DEFAULT_SCREENSAVER_SETTINGS,
  };
}

/**
 * Hook to update screensaver settings
 */
export function useUpdateScreensaverSettings() {
  return useUpdateSetting<ScreensaverSettings>({ meta: ANNOUNCE_FAILURE });
}

export { DEFAULT_SCREENSAVER_SETTINGS };
export type { ScreensaverSettings };
