import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useFamilyStore } from "@/stores/family-store";
import { safeRandomUUID } from "@/lib/uuid";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import type {
  HomeAssistantSettings,
  HAEntity,
  DashboardCard,
  Dashboard,
  HAServiceCall,
  HAServiceCallMany,
  EnergyConfig,
  EntityHistory,
  StatisticsPeriod,
  HaDashboardChoice,
} from "@/types/home-assistant";
import { isPinRequired, relockSettings } from "@/lib/pin-session";
import { requestErrorFrom } from "@/lib/user-error";
import { useEntitiesQuery } from "./use-ha-states";
import { toKWh, type PeriodTotals } from "@/plugins/energy/model";
import { serviceErrorFrom } from "@/lib/ha/service-error";
import { useFamilyTimeZone } from "./use-family-time";
import { familyTodayKey } from "@/lib/family-wall-time";
import { bucketStarts, dayStartIso, rangeStart, shapeSeries, type SeriesBucket, type SeriesRange } from "@/plugins/energy/series";

// ============================================================================
// Connection & Status Hooks
// ============================================================================

/** How often a failed read of the Home Assistant settings is tried again. */
const STATUS_RETRY_MS = 60_000;

// Hook to get Home Assistant connection status and settings
export function useHomeAssistantStatus() {
  const { family } = useFamilyStore();

  return useQuery({
    queryKey: ["home-assistant-status", family?.id],
    queryFn: async (): Promise<HomeAssistantSettings | null> => {
      if (!family?.id) return null;

      try {
        const response = await fetch(`/api/settings?family_id=${family.id}&key=${SETTINGS_KEYS.homeAssistant}`);
        if (!response.ok) {
          if (response.status === 404) return null;
          throw new Error("Failed to fetch Home Assistant status");
        }
        const data = await response.json();
        const settings = data.value as HomeAssistantSettings | null;

        // Migrate legacy dashboard_cards to dashboards if needed
        if (settings && !settings.dashboards && settings.dashboard_cards?.length) {
          settings.dashboards = [{
            id: "default",
            name: "Dashboard",
            type: "custom",
            cards: settings.dashboard_cards,
            position: 0,
            created_at: new Date().toISOString(),
          }];
        } else if (settings && !settings.dashboards) {
          settings.dashboards = [];
        }

        return settings;
      } catch (error) {
        // Deliberately rethrown, for the same reason as the entity-states
        // query below (see the long note at its own `catch`): swallowing this
        // made "we could not read your settings" indistinguishable from "you
        // have not set Home Assistant up". `isError` stayed false, `data`
        // came back null, and every caller read `settings?.url` as falsy —
        // so a 500 from /api/settings told a household with a perfectly good
        // Home Assistant that they had never connected one, and asked them to
        // go and do it.
        //
        // Nothing downstream regresses: every caller already reads `data`
        // optionally (`settings?.url`, `!!settings?.access_token`, or a
        // truthiness check), and `undefined` on error reads exactly as `null`
        // did. The `isPending`/`isLoading` callers are unaffected too — the
        // query leaves the pending status either way, it just lands on
        // `error` instead of `success`. What changes is only that `isError`
        // becomes readable by a screen that wants to say something truer.
        // `retry: false` below already stops this from becoming a retry storm.
        console.warn("[HomeAssistant] Status fetch error:", error);
        throw error instanceof Error ? error : new Error("Failed to fetch Home Assistant status");
      }
    },
    enabled: !!family?.id,
    retry: false,
    // The states poll and the safety alerts wait for this answer, and a wall
    // screen gets no focus or navigation to ask again: one failed read would
    // switch them off until the live connection reopens.
    refetchInterval: (query) => (query.state.status === "error" ? STATUS_RETRY_MS : false),
    staleTime: 30000,
  });
}

// Hook to get Home Assistant config (tests connection)
export function useHomeAssistantConfig(isConnected?: boolean) {
  const { family } = useFamilyStore();

  return useQuery({
    queryKey: ["home-assistant-config", family?.id],
    queryFn: async () => {
      if (!family?.id) return null;

      try {
        const response = await fetch(`/api/homeassistant?family_id=${family.id}`);
        if (!response.ok) {
          if (response.status === 401) return null;
          throw new Error("Failed to fetch Home Assistant config");
        }
        return response.json();
      } catch (error) {
        console.warn("[HomeAssistant] Config fetch error:", error);
        return null;
      }
    },
    enabled: !!family?.id && isConnected !== false,
    retry: false,
    staleTime: 60000,
  });
}

export type HAConnectionState = "ok" | "unauthorized" | "unreachable";

// Live connection probe for the settings page: tells a REJECTED token
// (HA returns 401 → the user must reconnect) apart from HA simply being
// unreachable (network / HA down). useHomeAssistantConfig collapses both to
// null, so it can't drive a reconnect prompt. Gate `enabled` on isConnected
// so this only runs when a token is actually saved.
export function useHomeAssistantConnectionCheck(enabled: boolean) {
  const { family } = useFamilyStore();

  return useQuery<HAConnectionState>({
    queryKey: ["home-assistant-connection-check", family?.id],
    queryFn: async (): Promise<HAConnectionState> => {
      const response = await fetch(`/api/homeassistant?family_id=${family!.id}`);
      if (response.ok) return "ok";
      if (response.status === 401) return "unauthorized";
      return "unreachable";
    },
    enabled: enabled && !!family?.id,
    retry: false,
    staleTime: 60000,
  });
}

/**
 * Whether the last check found a saved Home Assistant that does not answer.
 * An error is a check that got no answer at all: not known to be well either.
 */
export function isHaUnreachable(check: { data?: HAConnectionState; isError: boolean }): boolean {
  return check.isError || check.data === "unreachable";
}

// Hook to test Home Assistant connection before saving
export function useTestHomeAssistantConnection() {
  return useMutation({
    mutationFn: async (settings: { url: string; access_token: string }) => {
      const response = await fetch("/api/homeassistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });

      if (await isPinRequired(response)) throw new Error("pin_required");
      if (!response.ok) throw await requestErrorFrom(response, "Connection failed");

      return response.json();
    },
  });
}

// Hook to save Home Assistant settings
/**
 * The household's Home Assistant dashboards, for picking which become tabs on
 * Home Automation. Asked of Home Assistant through Tiedenwerk's server; no retry,
 * since a failure here means the page offers typing a path instead.
 */
export function useHaDashboardChoices(enabled: boolean) {
  const { family } = useFamilyStore();

  return useQuery({
    queryKey: ["ha-dashboard-choices", family?.id],
    enabled: enabled && !!family?.id,
    retry: false,
    staleTime: 60_000,
    queryFn: async (): Promise<HaDashboardChoice[]> => {
      if (!family?.id) return [];
      const response = await fetch(`/api/homeassistant/dashboards?family_id=${family.id}`);
      if (!response.ok) throw new Error(`listing dashboards failed (${response.status})`);
      const data = await response.json();
      return Array.isArray(data?.dashboards) ? data.dashboards : [];
    },
  });
}

export function useSaveHomeAssistantSettings() {
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();

  return useMutation({
    mutationFn: async (settings: Partial<HomeAssistantSettings>) => {
      if (!family?.id) throw new Error("No family");

      // A missing row is a successful GET with value: null. A failed read
      // must never turn a partial update into a replacement of all settings.
      const existingResponse = await fetch(`/api/settings?family_id=${family.id}&key=${SETTINGS_KEYS.homeAssistant}`);
      if (!existingResponse.ok) throw new Error("Could not read Home Assistant settings");
      const { value } = await existingResponse.json();
      if (value !== null && (!value || typeof value !== "object" || Array.isArray(value))) {
        throw new Error("Invalid Home Assistant settings");
      }
      const existingSettings: HomeAssistantSettings = value ?? { url: "", access_token: "", dashboards: [] };

      // Merge with new settings
      const newSettings: HomeAssistantSettings = {
        ...existingSettings,
        ...settings,
        last_connected: new Date().toISOString(),
      };

      const response = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          family_id: family.id,
          key: SETTINGS_KEYS.homeAssistant,
          value: newSettings,
        }),
      });

      if (!response.ok) {
        // A setting holding a secret needs the settings PIN on the server;
        // a lapsed unlock puts the PIN screen back up instead of failing.
        if (await isPinRequired(response)) {
          relockSettings();
          throw new Error("pin_required");
        }
        throw new Error("Failed to save Home Assistant settings");
      }

      return response.json();
    },
    onSuccess: async () => {
      // A quick second edit must start with the saved list. Refresh the
      // settings first, then probe the connection with the new credentials.
      await queryClient.invalidateQueries({ queryKey: ["home-assistant-status", family?.id] });
      queryClient.invalidateQueries({ queryKey: ["home-assistant-connection-check", family?.id] });
      queryClient.invalidateQueries({ queryKey: ["home-assistant-config", family?.id] });
      queryClient.invalidateQueries({ queryKey: ["home-assistant-entities", family?.id] });
      // A reconnect starts the shared poll again, if a refused token stopped it.
      // Also how an energy, Tesla or dashboard change reaches it: those save
      // through here, and the entities they name join the family's poll.
      queryClient.invalidateQueries({ queryKey: ["ha-states", family?.id] });
    },
  });
}

// Hook to disconnect Home Assistant
export function useDisconnectHomeAssistant() {
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();

  return useMutation({
    mutationFn: async () => {
      if (!family?.id) throw new Error("No family");

      const response = await fetch("/api/settings", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          family_id: family.id,
          key: SETTINGS_KEYS.homeAssistant,
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to disconnect");
      }

      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["home-assistant-status", family?.id] });
      queryClient.invalidateQueries({ queryKey: ["home-assistant-connection-check", family?.id] });
      queryClient.invalidateQueries({ queryKey: ["home-assistant-config", family?.id] });
      queryClient.invalidateQueries({ queryKey: ["home-assistant-entities", family?.id] });
      // The family's poll answered for a Home Assistant that is no longer
      // connected: drop it, so nothing (a safety alert above all) is read
      // from it again.
      queryClient.removeQueries({ queryKey: ["ha-states", family?.id] });
    },
  });
}

// ============================================================================
// Entity Hooks
// ============================================================================

// Hook to fetch Home Assistant entities
export function useHomeAssistantEntities(domain?: string, isConnected?: boolean) {
  const { family } = useFamilyStore();

  return useQuery({
    queryKey: ["home-assistant-entities", family?.id, domain],
    queryFn: async (): Promise<HAEntity[]> => {
      if (!family?.id) return [];

      try {
        const params = new URLSearchParams({ family_id: family.id });
        if (domain) params.append("domain", domain);

        const response = await fetch(`/api/homeassistant/states?${params}`);
        if (!response.ok) {
          if (response.status === 401) return [];
          throw new Error("Failed to fetch entities");
        }
        const data = await response.json();
        return data.entities;
      } catch (error) {
        console.warn("[HomeAssistant] Entities fetch error:", error);
        return [];
      }
    },
    enabled: !!family?.id && isConnected !== false,
    retry: false,
    staleTime: 30000,
    refetchInterval: isConnected ? 60000 : false, // 60 seconds - reduced for performance
  });
}

// Hook to read specific entities by ID: a selector over the family's one
// shared poll (useHaStates). Same signature and result shape as when each
// caller ran its own query, so its callers did not change.
export function useHomeAssistantEntityStates(
  entityIds: string[],
  isConnected?: boolean,
  // This reader's own rate (default HA_STATES_POLL_MS). The shared query is
  // asked at the fastest rate among the readers on screen, once per tick.
  refetchIntervalMs?: number,
) {
  return useEntitiesQuery(entityIds, entityIds.length > 0 && isConnected !== false, refetchIntervalMs);
}

// ============================================================================
// Dashboard Management Hooks
// ============================================================================

// Hook to get all dashboards
export function useDashboards() {
  const { data: status, isLoading } = useHomeAssistantStatus();
  return {
    data: status?.dashboards || [],
    isLoading,
  };
}

// Hook to get a specific dashboard by ID
export function useDashboard(dashboardId: string | undefined) {
  const { data: dashboards } = useDashboards();
  return dashboards.find((d) => d.id === dashboardId);
}

// Hook to create a new dashboard
export function useCreateDashboard() {
  const { family } = useFamilyStore();
  const { mutateAsync: saveSettings } = useSaveHomeAssistantSettings();

  return useMutation({
    mutationFn: async (dashboard: Omit<Dashboard, "id" | "position" | "created_at" | "cards">) => {
      const statusResponse = await fetch(`/api/settings?family_id=${family?.id}&key=${SETTINGS_KEYS.homeAssistant}`);
      // Not "no dashboards yet": the new one would replace the others.
      if (!statusResponse.ok) throw new Error("Failed to get settings");
      const data = await statusResponse.json();
      const settings: HomeAssistantSettings = data.value ?? { url: "", access_token: "", dashboards: [] };
      if (!settings.dashboards) settings.dashboards = [];

      const newDashboard: Dashboard = {
        ...dashboard,
        id: safeRandomUUID(),
        cards: [],
        position: settings.dashboards.length,
        created_at: new Date().toISOString(),
      };

      await saveSettings({
        dashboards: [...settings.dashboards, newDashboard],
      });

      return newDashboard;
    },
  });
}

// Hook to update a dashboard
export function useUpdateDashboard() {
  const { family } = useFamilyStore();
  const { mutateAsync: saveSettings } = useSaveHomeAssistantSettings();

  return useMutation({
    mutationFn: async ({ dashboardId, updates }: { dashboardId: string; updates: Partial<Dashboard> }) => {
      const statusResponse = await fetch(`/api/settings?family_id=${family?.id}&key=${SETTINGS_KEYS.homeAssistant}`);
      if (!statusResponse.ok) throw new Error("Failed to get settings");

      const data = await statusResponse.json();
      const settings = data.value as HomeAssistantSettings;
      if (!settings.dashboards) settings.dashboards = [];

      const updatedDashboards = settings.dashboards.map((d) =>
        d.id === dashboardId ? { ...d, ...updates } : d
      );

      await saveSettings({ dashboards: updatedDashboards });
    },
  });
}

// Hook to delete a dashboard
export function useDeleteDashboard() {
  const { family } = useFamilyStore();
  const { mutateAsync: saveSettings } = useSaveHomeAssistantSettings();

  return useMutation({
    mutationFn: async (dashboardId: string) => {
      const statusResponse = await fetch(`/api/settings?family_id=${family?.id}&key=${SETTINGS_KEYS.homeAssistant}`);
      if (!statusResponse.ok) throw new Error("Failed to get settings");

      const data = await statusResponse.json();
      const settings = data.value as HomeAssistantSettings;
      if (!settings.dashboards) settings.dashboards = [];

      const updatedDashboards = settings.dashboards
        .filter((d) => d.id !== dashboardId)
        .map((d, index) => ({ ...d, position: index }));

      await saveSettings({ dashboards: updatedDashboards });
    },
  });
}

// Hook to reorder dashboards
export function useReorderDashboards() {
  const { family } = useFamilyStore();
  const { mutateAsync: saveSettings } = useSaveHomeAssistantSettings();

  return useMutation({
    mutationFn: async (dashboardIds: string[]) => {
      const statusResponse = await fetch(`/api/settings?family_id=${family?.id}&key=${SETTINGS_KEYS.homeAssistant}`);
      if (!statusResponse.ok) throw new Error("Failed to get settings");

      const data = await statusResponse.json();
      const settings = data.value as HomeAssistantSettings;
      if (!settings.dashboards) settings.dashboards = [];

      const dashboardMap = new Map(settings.dashboards.map((d) => [d.id, d]));
      const reorderedDashboards = dashboardIds
        .map((id, index) => {
          const dashboard = dashboardMap.get(id);
          return dashboard ? { ...dashboard, position: index } : null;
        })
        .filter((d): d is Dashboard => d !== null);

      await saveSettings({ dashboards: reorderedDashboards });
    },
  });
}

// ============================================================================
// Dashboard Card Hooks (for specific dashboard)
// ============================================================================

// Hook to add a card to a specific dashboard
export function useAddCardToDashboard() {
  const { family } = useFamilyStore();
  const { mutateAsync: saveSettings } = useSaveHomeAssistantSettings();

  return useMutation({
    mutationFn: async ({ dashboardId, card }: { dashboardId: string; card: Omit<DashboardCard, "id" | "position"> }) => {
      const statusResponse = await fetch(`/api/settings?family_id=${family?.id}&key=${SETTINGS_KEYS.homeAssistant}`);
      if (!statusResponse.ok) throw new Error("Failed to get settings");

      const data = await statusResponse.json();
      const settings = data.value as HomeAssistantSettings;
      if (!settings.dashboards) settings.dashboards = [];

      const dashboard = settings.dashboards.find((d) => d.id === dashboardId);
      if (!dashboard) throw new Error("Dashboard not found");

      // Check if entity already exists in this dashboard
      if (dashboard.cards.some((c) => c.entity_id === card.entity_id)) {
        throw new Error("Entity already on dashboard");
      }

      const newCard: DashboardCard = {
        ...card,
        id: safeRandomUUID(),
        position: dashboard.cards.length,
      };

      const updatedDashboards = settings.dashboards.map((d) =>
        d.id === dashboardId ? { ...d, cards: [...d.cards, newCard] } : d
      );

      await saveSettings({ dashboards: updatedDashboards });
      return newCard;
    },
  });
}

// Hook to remove a card from a dashboard
export function useRemoveCardFromDashboard() {
  const { family } = useFamilyStore();
  const { mutateAsync: saveSettings } = useSaveHomeAssistantSettings();

  return useMutation({
    mutationFn: async ({ dashboardId, cardId }: { dashboardId: string; cardId: string }) => {
      const statusResponse = await fetch(`/api/settings?family_id=${family?.id}&key=${SETTINGS_KEYS.homeAssistant}`);
      if (!statusResponse.ok) throw new Error("Failed to get settings");

      const data = await statusResponse.json();
      const settings = data.value as HomeAssistantSettings;
      if (!settings.dashboards) settings.dashboards = [];

      const updatedDashboards = settings.dashboards.map((d) => {
        if (d.id !== dashboardId) return d;
        const updatedCards = d.cards
          .filter((c) => c.id !== cardId)
          .map((c, index) => ({ ...c, position: index }));
        return { ...d, cards: updatedCards };
      });

      await saveSettings({ dashboards: updatedDashboards });
    },
  });
}

// Hook to update a card in a dashboard
export function useUpdateCardInDashboard() {
  const { family } = useFamilyStore();
  const { mutateAsync: saveSettings } = useSaveHomeAssistantSettings();

  return useMutation({
    mutationFn: async ({
      dashboardId,
      cardId,
      updates,
    }: {
      dashboardId: string;
      cardId: string;
      updates: Partial<DashboardCard>;
    }) => {
      const statusResponse = await fetch(`/api/settings?family_id=${family?.id}&key=${SETTINGS_KEYS.homeAssistant}`);
      if (!statusResponse.ok) throw new Error("Failed to get settings");

      const data = await statusResponse.json();
      const settings = data.value as HomeAssistantSettings;
      if (!settings.dashboards) settings.dashboards = [];

      const updatedDashboards = settings.dashboards.map((d) => {
        if (d.id !== dashboardId) return d;
        const updatedCards = d.cards.map((c) =>
          c.id === cardId ? { ...c, ...updates } : c
        );
        return { ...d, cards: updatedCards };
      });

      await saveSettings({ dashboards: updatedDashboards });
    },
  });
}

// Hook to reorder cards in a dashboard
export function useReorderCardsInDashboard() {
  const { family } = useFamilyStore();
  const { mutateAsync: saveSettings } = useSaveHomeAssistantSettings();

  return useMutation({
    mutationFn: async ({ dashboardId, cardIds }: { dashboardId: string; cardIds: string[] }) => {
      const statusResponse = await fetch(`/api/settings?family_id=${family?.id}&key=${SETTINGS_KEYS.homeAssistant}`);
      if (!statusResponse.ok) throw new Error("Failed to get settings");

      const data = await statusResponse.json();
      const settings = data.value as HomeAssistantSettings;
      if (!settings.dashboards) settings.dashboards = [];

      const updatedDashboards = settings.dashboards.map((d) => {
        if (d.id !== dashboardId) return d;
        const cardMap = new Map(d.cards.map((c) => [c.id, c]));
        const reorderedCards = cardIds
          .map((id, index) => {
            const card = cardMap.get(id);
            return card ? { ...card, position: index } : null;
          })
          .filter((c): c is DashboardCard => c !== null);
        return { ...d, cards: reorderedCards };
      });

      await saveSettings({ dashboards: updatedDashboards });
    },
  });
}

// ============================================================================
// Legacy Dashboard Card Hooks (for backwards compatibility)
// ============================================================================

// Hook to get dashboard cards (from first dashboard or legacy)
export function useDashboardCards() {
  const { data: status } = useHomeAssistantStatus();
  // Return cards from first dashboard or legacy dashboard_cards
  if (status?.dashboards?.length) {
    return status.dashboards[0].cards;
  }
  return status?.dashboard_cards || [];
}

// Legacy hook to add a card (adds to first dashboard)
export function useAddDashboardCard() {
  const addCard = useAddCardToDashboard();
  const { data: status } = useHomeAssistantStatus();
  const createDashboard = useCreateDashboard();

  return useMutation({
    mutationFn: async (card: Omit<DashboardCard, "id" | "position">) => {
      let dashboardId = status?.dashboards?.[0]?.id;

      // Create default dashboard if none exists
      if (!dashboardId) {
        const newDashboard = await createDashboard.mutateAsync({
          name: "Dashboard",
          type: "custom",
        });
        dashboardId = newDashboard.id;
      }

      return addCard.mutateAsync({ dashboardId, card });
    },
  });
}

// Legacy hook to remove a card (removes from first dashboard)
export function useRemoveDashboardCard() {
  const removeCard = useRemoveCardFromDashboard();
  const { data: status } = useHomeAssistantStatus();

  return useMutation({
    mutationFn: async (cardId: string) => {
      const dashboardId = status?.dashboards?.[0]?.id;
      if (!dashboardId) throw new Error("No dashboard found");
      return removeCard.mutateAsync({ dashboardId, cardId });
    },
  });
}

// Legacy hook to update a card
export function useUpdateDashboardCard() {
  const updateCard = useUpdateCardInDashboard();
  const { data: status } = useHomeAssistantStatus();

  return useMutation({
    mutationFn: async ({ cardId, updates }: { cardId: string; updates: Partial<DashboardCard> }) => {
      const dashboardId = status?.dashboards?.[0]?.id;
      if (!dashboardId) throw new Error("No dashboard found");
      return updateCard.mutateAsync({ dashboardId, cardId, updates });
    },
  });
}

// Legacy hook to reorder cards
export function useReorderDashboardCards() {
  const reorderCards = useReorderCardsInDashboard();
  const { data: status } = useHomeAssistantStatus();

  return useMutation({
    mutationFn: async (cardIds: string[]) => {
      const dashboardId = status?.dashboards?.[0]?.id;
      if (!dashboardId) throw new Error("No dashboard found");
      return reorderCards.mutateAsync({ dashboardId, cardIds });
    },
  });
}

// ============================================================================
// Energy Configuration Hooks
// ============================================================================

// Hook to get energy configuration
export function useEnergyConfig() {
  const { data: status } = useHomeAssistantStatus();
  return status?.energy_config;
}

// Hook to save energy configuration
export function useSaveEnergyConfig() {
  const { mutateAsync: saveSettings } = useSaveHomeAssistantSettings();

  return useMutation({
    mutationFn: async (config: EnergyConfig) => {
      await saveSettings({ energy_config: config });
    },
  });
}

// ============================================================================
// History & Statistics Hooks
// ============================================================================

// Hook to fetch history for a single entity
export function useEntityHistory(
  entityId: string | undefined,
  startTime: string,
  endTime?: string,
  options?: { enabled?: boolean }
) {
  const { family } = useFamilyStore();

  return useQuery({
    queryKey: ["home-assistant-history", family?.id, entityId, startTime, endTime],
    queryFn: async (): Promise<EntityHistory | null> => {
      if (!family?.id || !entityId) return null;

      const params = new URLSearchParams({
        family_id: family.id,
        entity_ids: entityId,
        start_time: startTime,
      });
      if (endTime) params.append("end_time", endTime);

      const response = await fetch(`/api/homeassistant/history?${params}`);
      if (!response.ok) {
        throw new Error("Failed to fetch history");
      }

      const data = await response.json();
      return data.histories?.[0] || null;
    },
    enabled: !!family?.id && !!entityId && options?.enabled !== false,
    staleTime: 60000, // 1 minute
    retry: false,
  });
}

/**
 * The end of a history window that is "now": the moment each request is made.
 *
 * A query that refetches every minute then asks for the minute that just
 * passed as well. The week and month charts used to compute their end once,
 * when the day or the tab changed, and put the timestamp in the query: every
 * refetch after that asked for the same window again, and the chart stood
 * still until midnight. As the end of the query key this is a constant, so
 * it stays one query whose window moves.
 */
export const HISTORY_END_NOW = "now";

/** The query string of a history request. */
export function historyParams(
  familyId: string,
  entityIds: readonly string[],
  startTime: string,
  endTime: string | undefined,
  significantChangesOnly: boolean | undefined,
  now: Date = new Date(),
): URLSearchParams {
  const params = new URLSearchParams({
    family_id: familyId,
    entity_ids: entityIds.join(","),
    start_time: startTime,
  });
  const end = endTime === HISTORY_END_NOW ? now.toISOString() : endTime;
  if (end) params.append("end_time", end);
  if (significantChangesOnly) params.append("significant_changes_only", "true");
  return params;
}

// Hook to fetch history for multiple entities. `endTime` may be HISTORY_END_NOW.
export function useMultiEntityHistory(
  entityIds: string[],
  startTime: string,
  endTime?: string,
  options?: { enabled?: boolean; significantChangesOnly?: boolean }
) {
  const { family } = useFamilyStore();

  return useQuery({
    queryKey: ["home-assistant-history-multi", family?.id, entityIds, startTime, endTime, options?.significantChangesOnly],
    queryFn: async (): Promise<EntityHistory[]> => {
      if (!family?.id || entityIds.length === 0) return [];

      const params = historyParams(family.id, entityIds, startTime, endTime, options?.significantChangesOnly);

      const response = await fetch(`/api/homeassistant/history?${params}`);
      if (!response.ok) {
        throw new Error("Failed to fetch history");
      }

      const data = await response.json();
      return data.histories || [];
    },
    enabled: !!family?.id && entityIds.length > 0 && options?.enabled !== false,
    staleTime: 60000,
    refetchInterval: 60000, // Refetch every minute
    retry: false,
  });
}

// ============================================================================
// Service Call Hooks
// ============================================================================

// Hook to call Home Assistant service
export function useCallService() {
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();

  return useMutation({
    mutationFn: async (serviceCall: HAServiceCall | HAServiceCallMany) => {
      if (!family?.id) throw new Error("No family");

      const response = await fetch("/api/homeassistant/services", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          family_id: family.id,
          ...serviceCall,
        }),
      });

      if (!response.ok) {
        throw serviceErrorFrom(await response.json().catch(() => null));
      }

      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["home-assistant-entities", family?.id] });
      queryClient.invalidateQueries({ queryKey: ["home-assistant-entity-states", family?.id] });
      queryClient.invalidateQueries({ queryKey: ["ha-states", family?.id] });
    },
  });
}

// Convenience hook to toggle a switch/light
export function useToggleEntity() {
  const { mutateAsync: callService, isPending } = useCallService();

  const toggle = async (entityId: string, currentState: string) => {
    const domain = entityId.split(".")[0];
    const service = currentState === "on" ? "turn_off" : "turn_on";

    await callService({
      domain,
      service,
      entity_id: entityId,
    });
  };

  return { toggle, isPending };
}

// Convenience hook for vacuum commands
export function useVacuumCommand() {
  const { mutateAsync: callService, isPending } = useCallService();

  const start = async (entityId: string) => {
    await callService({ domain: "vacuum", service: "start", entity_id: entityId });
  };

  const pause = async (entityId: string) => {
    await callService({ domain: "vacuum", service: "pause", entity_id: entityId });
  };

  const stop = async (entityId: string) => {
    await callService({ domain: "vacuum", service: "stop", entity_id: entityId });
  };

  const returnToBase = async (entityId: string) => {
    await callService({ domain: "vacuum", service: "return_to_base", entity_id: entityId });
  };

  const setFanSpeed = async (entityId: string, fanSpeed: string) => {
    await callService({
      domain: "vacuum",
      service: "set_fan_speed",
      entity_id: entityId,
      service_data: { fan_speed: fanSpeed },
    });
  };

  return { start, pause, stop, returnToBase, setFanSpeed, isPending };
}

// Convenience hook for media player control
export function useMediaPlayerControl() {
  const { mutateAsync: callService, isPending } = useCallService();

  const play = async (entityId: string) => {
    await callService({ domain: "media_player", service: "media_play", entity_id: entityId });
  };

  const pause = async (entityId: string) => {
    await callService({ domain: "media_player", service: "media_pause", entity_id: entityId });
  };

  const stop = async (entityId: string) => {
    await callService({ domain: "media_player", service: "media_stop", entity_id: entityId });
  };

  const next = async (entityId: string) => {
    await callService({ domain: "media_player", service: "media_next_track", entity_id: entityId });
  };

  const previous = async (entityId: string) => {
    await callService({ domain: "media_player", service: "media_previous_track", entity_id: entityId });
  };

  const setVolume = async (entityId: string, volume: number) => {
    await callService({
      domain: "media_player",
      service: "volume_set",
      entity_id: entityId,
      service_data: { volume_level: volume },
    });
  };

  const mute = async (entityId: string, mute: boolean) => {
    await callService({
      domain: "media_player",
      service: "volume_mute",
      entity_id: entityId,
      service_data: { is_volume_muted: mute },
    });
  };

  const selectSource = async (entityId: string, source: string) => {
    await callService({
      domain: "media_player",
      service: "select_source",
      entity_id: entityId,
      service_data: { source },
    });
  };

  return { play, pause, stop, next, previous, setVolume, mute, selectSource, isPending };
}

// Convenience hook for lock control
export function useLockControl() {
  const { mutateAsync: callService, isPending } = useCallService();

  const lock = async (entityId: string) => {
    await callService({ domain: "lock", service: "lock", entity_id: entityId });
  };

  const unlock = async (entityId: string) => {
    await callService({ domain: "lock", service: "unlock", entity_id: entityId });
  };

  return { lock, unlock, isPending };
}

// Convenience hook for fan control
export function useFanControl() {
  const { mutateAsync: callService, isPending } = useCallService();

  const turnOn = async (entityId: string) => {
    await callService({ domain: "fan", service: "turn_on", entity_id: entityId });
  };

  const turnOff = async (entityId: string) => {
    await callService({ domain: "fan", service: "turn_off", entity_id: entityId });
  };

  const setSpeed = async (entityId: string, percentage: number) => {
    await callService({
      domain: "fan",
      service: "set_percentage",
      entity_id: entityId,
      service_data: { percentage },
    });
  };

  const setOscillating = async (entityId: string, oscillating: boolean) => {
    await callService({
      domain: "fan",
      service: "oscillate",
      entity_id: entityId,
      service_data: { oscillating },
    });
  };

  const setPresetMode = async (entityId: string, presetMode: string) => {
    await callService({
      domain: "fan",
      service: "set_preset_mode",
      entity_id: entityId,
      service_data: { preset_mode: presetMode },
    });
  };

  return { turnOn, turnOff, setSpeed, setOscillating, setPresetMode, isPending };
}

// Convenience hook for alarm panel control
export function useAlarmControl() {
  const { mutateAsync: callService, isPending } = useCallService();

  const disarm = async (entityId: string, code?: string) => {
    await callService({
      domain: "alarm_control_panel",
      service: "alarm_disarm",
      entity_id: entityId,
      service_data: code ? { code } : undefined,
    });
  };

  const armHome = async (entityId: string, code?: string) => {
    await callService({
      domain: "alarm_control_panel",
      service: "alarm_arm_home",
      entity_id: entityId,
      service_data: code ? { code } : undefined,
    });
  };

  const armAway = async (entityId: string, code?: string) => {
    await callService({
      domain: "alarm_control_panel",
      service: "alarm_arm_away",
      entity_id: entityId,
      service_data: code ? { code } : undefined,
    });
  };

  const armNight = async (entityId: string, code?: string) => {
    await callService({
      domain: "alarm_control_panel",
      service: "alarm_arm_night",
      entity_id: entityId,
      service_data: code ? { code } : undefined,
    });
  };

  return { disarm, armHome, armAway, armNight, isPending };
}

// ============================================================================
// Energy statistics hooks
// ============================================================================

/**
 * The instant the family's today began, ISO (lib/family-wall-time.ts: its
 * zone, else the server's, else this device's while that loads); moves on at
 * the family's midnight, not the device's.
 */
export function useFamilyDayStart(): string {
  const zone = useFamilyTimeZone();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => clearInterval(interval);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- tick re-reads the clock each minute
  const today = useMemo(() => familyTodayKey(zone), [zone, tick]);
  return useMemo(() => dayStartIso(today, zone), [today, zone]);
}

/** A period's totals in kWh: undefined when not configured, null when configured but Home Assistant gave no result, never 0. */
export interface EnergyPeriodStats {
  solarToday: number | null | undefined;
  gridImport: number | null | undefined;
  gridExport: number | null | undefined;
  batteryIn: number | null | undefined;
  batteryOut: number | null | undefined;
  gridToBattery: number | null | undefined;
  /** The same figures under the energy model's names (plugins/energy/model.ts). */
  totals: PeriodTotals;
  isLoading: boolean;
  error: Error | null;
  /** Ask Home Assistant again (the energy page's refresh button). */
  refetch: () => void;
}

/**
 * Today's energy totals, live (the history path), in kWh. Only today: the
 * week, month and year figures add up the statistics buckets the bars are
 * drawn from (useEnergySeries). `"day"` is the same as `"today"`.
 */
export function useEnergyPeriodStats(
  config: EnergyConfig | undefined,
  period: "today" | "day" = "today"
): EnergyPeriodStats {
  const { family } = useFamilyStore();

  // The family's midnight (not this device's), moved on at midnight.
  const startTime = useFamilyDayStart();
  const periodKey = period === "day" ? "today" : period;

  // Collect energy entity IDs
  const entityIds = config
    ? [
        config.solar_energy_today,
        config.grid_import,
        config.grid_export,
        config.battery_energy_in,
        config.battery_energy_out,
        config.grid_to_battery_energy,
      ].filter((id): id is string => !!id)
    : [];

  // The unit each counter reports, from the shared snapshot: a Wh counter's
  // change is Wh, not kWh. Applied after the fetch, so units are not part of
  // the query and a late snapshot costs no second request.
  const unitsQuery = useEntitiesQuery(entityIds, entityIds.length > 0 && !!config);
  const unitEntities = unitsQuery.data;

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["home-assistant-energy-period-stats", family?.id, entityIds, periodKey, startTime],
    queryFn: async (): Promise<Record<string, number>> => {
      if (!family?.id || entityIds.length === 0) return {};

      const params = new URLSearchParams({
        family_id: family.id,
        statistic_ids: entityIds.join(","),
        period: "day",
        start_time: startTime,
      });

      const response = await fetch(`/api/homeassistant/statistics?${params}`);
      if (!response.ok) {
        throw new Error("Failed to fetch energy statistics");
      }

      const responseData = await response.json();
      const statistics: Record<string, StatisticsPeriod[]> = responseData.statistics || {};

      // Raw sums per entity, in the unit it reports (converted below). An id
      // with no result, or none with a change, is left out.
      // (lib/home/ha-statistics.ts has the server's summedChange; it pulls in
      // server-only code, so the three lines are repeated here.)
      const totals: Record<string, number> = {};
      for (const [entityId, periods] of Object.entries(statistics)) {
        let total: number | null = null;
        for (const p of periods ?? []) {
          if (typeof p.change === "number" && Number.isFinite(p.change)) total = (total ?? 0) + p.change;
        }
        if (total !== null) totals[entityId] = total;
      }

      return totals;
    },
    enabled: !!family?.id && entityIds.length > 0 && !!config,
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
    retry: 1,
  });

  const unitOf = new Map((unitEntities ?? []).map((e) => [e.entity_id, e.attributes?.unit_of_measurement]));
  // undefined: not configured. null: configured, but no data — or its unit
  // is not known yet: before the snapshot arrives a Wh counter would read as
  // kWh for a render, a thousandfold figure that then corrects itself.
  const of = (id: string | undefined): number | null | undefined => {
    if (!id) return undefined;
    const raw = data?.[id];
    if (raw === undefined || unitEntities === undefined) return null;
    return toKWh(raw, unitOf.get(id));
  };
  const totals: PeriodTotals = {
    solarKWh: of(config?.solar_energy_today),
    importKWh: of(config?.grid_import),
    exportKWh: of(config?.grid_export),
    batteryInKWh: of(config?.battery_energy_in),
    batteryOutKWh: of(config?.battery_energy_out),
    gridToBatteryKWh: of(config?.grid_to_battery_energy),
  };
  return {
    solarToday: totals.solarKWh,
    gridImport: totals.importKWh,
    gridExport: totals.exportKWh,
    batteryIn: totals.batteryInKWh,
    batteryOut: totals.batteryOutKWh,
    gridToBattery: totals.gridToBatteryKWh,
    totals,
    isLoading: isLoading || (unitsQuery.isLoading && entityIds.length > 0),
    // Without the units the totals stay "—": that is a failure to show and retry, not an empty day.
    error: ((error ?? (unitEntities === undefined ? unitsQuery.error : null)) as Error | null) ?? null,
    refetch: () => {
      void refetch();
      if (unitsQuery.isError) void unitsQuery.refetch();
    },
  };
}

export interface EnergySeries {
  buckets: SeriesBucket[];
  /** "statistics" from Home Assistant's long-term statistics; "history" is the fallback. */
  source: "statistics" | "history";
  /** Ids Home Assistant keeps no long-term statistics for (and, on a year, no fallback). */
  missing: string[];
}

/**
 * Energy per day (week, month) or per month (year) for the energy page's bars,
 * from Home Assistant's long-term statistics, in kWh. One request for every id.
 */
export function useEnergySeries(range: SeriesRange, ids: string[], options?: { enabled?: boolean }) {
  const { family } = useFamilyStore();
  // The family's zone draws the day and month edges (series.ts bucketStarts).
  const zone = useFamilyTimeZone();

  return useQuery({
    queryKey: ["ha-energy-series", family?.id, range, ids, zone],
    queryFn: async (): Promise<EnergySeries> => {
      if (!family?.id || ids.length === 0) return { buckets: [], source: "statistics", missing: [] };
      const now = new Date();
      const params = new URLSearchParams({
        family_id: family.id,
        statistic_ids: ids.join(","),
        period: range === "year" ? "month" : "day",
        start_time: rangeStart(range, now, zone).toISOString(),
        units: "energy:kWh",
        // The opt-in for the socket's long-term statistics; the live totals
        // (useEnergyPeriodStats) stay on the history path.
        source: "statistics",
        bucket_starts: bucketStarts(range, now, zone).join(","),
      });
      const response = await fetch(`/api/homeassistant/statistics?${params}`);
      if (!response.ok) throw new Error("Failed to fetch energy statistics");
      const data = await response.json();
      return {
        buckets: shapeSeries(range, now, ids, data.statistics ?? {}, zone),
        source: data.source === "history" ? "history" : "statistics",
        missing: Array.isArray(data.missing) ? data.missing.filter((m: unknown): m is string => typeof m === "string") : [],
      };
    },
    enabled: !!family?.id && ids.length > 0 && options?.enabled !== false,
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
    retry: false,
  });
}
