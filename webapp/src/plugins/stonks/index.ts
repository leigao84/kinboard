import { LineChart } from "lucide-react";
import type { SurfacePlugin } from "../types";
import { useTickersCount } from "@/hooks/use-nav-summary";

export const stonksPlugin: SurfacePlugin = {
  id: "stonks",
  navItem: {
    href: "/stonks",
    icon: LineChart,
    labelKey: "stonks",
  },
  hasDashboardWidget: true,
  isNavVisible: (ctx) => {
    if (ctx.ownDataLoading) return "loading";
    return (ctx.ownDataCount ?? 0) > 0;
  },
  useOwnDataCount: useTickersCount,
};
