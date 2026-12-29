"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useFamilyStore } from "@/stores/family-store";
import { mediaQueryChanges, useBrowserValue } from "@/hooks/use-browser-value";
import { photoRefetchInterval } from "@/lib/photo-refetch";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { isPinRequired, relockSettings } from "@/lib/pin-session";

export interface UnsplashSettings {
  access_key: string;
  monthly_terms?: Record<string, string[]>;
}

export interface UnsplashPhoto {
  id: string;
  url: string;
  photographer: string;
  photographerUrl: string;
  downloadLocation: string | null;
  location: string | null;
  description: string | null;
}

// Hook to get Unsplash connection status
export function useUnsplashStatus() {
  const { family } = useFamilyStore();

  return useQuery({
    queryKey: ["unsplash-status", family?.id],
    queryFn: async (): Promise<UnsplashSettings | null> => {
      if (!family?.id) {
        return null;
      }

      try {
        const response = await fetch(`/api/settings?family_id=${family.id}&key=${SETTINGS_KEYS.unsplash}`);
        if (!response.ok) {
          // 404 means not configured yet - return null, don't throw
          if (response.status === 404) {
            return null;
          }
          throw new Error("Failed to fetch Unsplash status");
        }
        const data = await response.json();
        return data.value as UnsplashSettings | null;
      } catch (error) {
        // Rethrown: a read that failed is not "never set up".
        console.warn("[Unsplash] Status fetch error:", error);
        throw error;
      }
    },
    enabled: !!family?.id,
    retry: false, // Don't retry on failure
    staleTime: 30000, // Consider data fresh for 30 seconds
  });
}

const LANDSCAPE = "(orientation: landscape)";
const readLandscape = () => window.matchMedia(LANDSCAPE).matches;
const landscapeChanges = mediaQueryChanges(LANDSCAPE);

// Hook to get monthly photos from Unsplash, in this screen's shape
/**
 * `enabled` exists so callers that pick between photo sources can leave this
 * one alone. Asking Unsplash on a board configured for Immich is a request
 * that can only fail, and on an instance with no Unsplash key it fails as a
 * 401 the browser prints to the console whatever this hook does with it.
 */
export function useUnsplashMonthlyPhotos(enabled = true) {
  const { family } = useFamilyStore();
  const landscape = useBrowserValue(readLandscape, false, landscapeChanges);

  return useQuery({
    // The orientation, not the size: a window dragged wider asks for nothing new.
    queryKey: ["unsplash-monthly-photos", family?.id, landscape ? "landscape" : "portrait"],
    queryFn: async (): Promise<UnsplashPhoto[]> => {
      if (!family?.id) {
        return [];
      }

      try {
        const params = new URLSearchParams({
          family_id: family.id,
          width: String(Math.round(window.innerWidth * window.devicePixelRatio)),
          height: String(Math.round(window.innerHeight * window.devicePixelRatio)),
        });
        const response = await fetch(`/api/unsplash/photos?${params}`);
        if (!response.ok) {
          if (response.status === 401) {
            return [];
          }
          throw new Error("Failed to fetch Unsplash photos");
        }
        return await response.json() as UnsplashPhoto[];
      } catch (error) {
        // Thrown on: [] would replace the photos the screensaver is showing.
        console.warn("[Unsplash] Monthly photos fetch error:", error);
        throw error;
      }
    },
    enabled: enabled && !!family?.id,
    retry: false,
    staleTime: 60 * 60 * 1000, // 1 hour
    refetchInterval: photoRefetchInterval(60 * 60 * 1000), // 1 hour
  });
}

// Hook to save Unsplash settings
export function useSaveUnsplashSettings() {
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();

  return useMutation({
    mutationFn: async (settings: UnsplashSettings) => {
      if (!family?.id) throw new Error("No family");

      const response = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          family_id: family.id,
          key: SETTINGS_KEYS.unsplash,
          value: settings,
        }),
      });

      if (!response.ok) {
        // A setting holding a secret needs the settings PIN on the server;
        // a lapsed unlock puts the PIN screen back up instead of failing.
        if (await isPinRequired(response)) {
          relockSettings();
          throw new Error("pin_required");
        }
        throw new Error("Failed to save Unsplash settings");
      }

      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["unsplash-status", family?.id] });
      queryClient.invalidateQueries({ queryKey: ["unsplash-monthly-photos", family?.id] });
    },
  });
}

// Hook to test Unsplash connection
export function useTestUnsplashConnection() {
  return useMutation({
    mutationFn: async (accessKey: string): Promise<boolean> => {
      const response = await fetch("https://api.unsplash.com/photos/random?count=1", {
        headers: {
          Authorization: `Client-ID ${accessKey}`,
        },
      });

      if (!response.ok) {
        throw new Error("Connection failed");
      }

      return true;
    },
  });
}

// Hook to disconnect Unsplash
export function useDisconnectUnsplash() {
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();

  return useMutation({
    mutationFn: async () => {
      if (!family?.id) throw new Error("No family");

      const response = await fetch(`/api/settings`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          family_id: family.id,
          key: SETTINGS_KEYS.unsplash,
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to disconnect");
      }

      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["unsplash-status", family?.id] });
      queryClient.invalidateQueries({ queryKey: ["unsplash-monthly-photos", family?.id] });
    },
  });
}
