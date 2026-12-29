import { Zap } from "lucide-react";
import type { SurfacePlugin } from "../types";
import { useEnergyConfig } from "@/hooks";
import { useHomeAssistantStatus } from "@/hooks/use-home-assistant";
import { isEnergyConfigured } from "./live-power";

/** Returns 1 if at least one core energy sensor is configured, else 0. */
function useEnergyOwnDataCount(): { count: number | undefined; loading: boolean } {
  const { isPending } = useHomeAssistantStatus();
  const energyConfig = useEnergyConfig();
  if (isPending) return { count: undefined, loading: true };
  const configured = isEnergyConfigured(energyConfig);
  return { count: configured ? 1 : 0, loading: false };
}

export const energyPlugin: SurfacePlugin = {
  id: "energy",
  navItem: {
    href: "/energy",
    icon: Zap,
    labelKey: "energy",
  },
  isNavVisible: (ctx) => {
    if (ctx.haLoading) return "loading";
    if (!ctx.haConnected) return false;
    if (ctx.ownDataLoading) return "loading";
    return (ctx.ownDataCount ?? 0) > 0;
  },
  useOwnDataCount: useEnergyOwnDataCount,
};
