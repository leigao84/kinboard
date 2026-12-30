import { Car } from "lucide-react";
import type { SurfacePlugin } from "../types";
import { useVehiclesCount } from "@/hooks/use-nav-summary";

export const vehiclesPlugin: SurfacePlugin = {
  id: "vehicles",
  navItem: {
    href: "/vehicles",
    icon: Car,
    labelKey: "vehicles",
    order: 120,
    overview: { group: "house", order: 30 },
  },
  settings: {
    category: "connections",
    order: 40,
    labelKey: "settings.itemVehiclesLabel",
    descriptionKey: "settings.itemVehiclesDescription",
  },
  hasDashboardWidget: true,
  isNavVisible: (ctx) => {
    if (ctx.ownDataLoading) return "loading";
    return (ctx.ownDataCount ?? 0) > 0;
  },
  useOwnDataCount: useVehiclesCount,
};
