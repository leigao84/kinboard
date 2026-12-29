import { create } from "zustand";

export type RealtimeStatus = "connecting" | "connected" | "disconnected";

interface RealtimeStatusState {
  status: RealtimeStatus;
  setStatus: (status: RealtimeStatus) => void;
  /** The build the server says it runs (lib/build-id.ts); null until it has. */
  serverBuild: string | null;
  setServerBuild: (id: string) => void;
  /** The server hears Home Assistant's changes as they happen and passes them on (lib/ha/live-states.ts). */
  haLive: boolean;
  setHaLive: (live: boolean) => void;
  /** The same for Music Assistant (hooks/listen-to-media.ts). */
  mediaLive: boolean;
  /** Counts up when the server says this device's sensor saw somebody come or go (hooks/use-presence.ts). */
  presenceChanges: number;
  presenceChanged: () => void;
}

export const useRealtimeStatusStore = create<RealtimeStatusState>((set) => ({
  status: "connecting",
  setStatus: (status) => set({ status }),
  serverBuild: null,
  setServerBuild: (serverBuild) => set({ serverBuild }),
  haLive: false,
  setHaLive: (haLive) => set({ haLive }),
  mediaLive: false,
  presenceChanges: 0,
  presenceChanged: () => set((s) => ({ presenceChanges: s.presenceChanges + 1 })),
}));
