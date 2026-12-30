import { LineChart } from "lucide-react";
import type { SurfacePlugin } from "../types";
import { useTickersCount } from "@/hooks/use-nav-summary";

export const stonksPlugin: SurfacePlugin = {
  id: "stonks",
  navItem: {
    href: "/stonks",
    icon: LineChart,
    labelKey: "stonks",
    order: 130,
    overview: { group: "leisure", order: 60 },
  },
  settings: {
    category: "connections",
    order: 50,
    labelKey: "settings.itemStonksLabel",
    descriptionKey: "settings.itemStonksDescription",
    sections: [
      { anchor: "add-symbol", labelKey: "settings.stonks.addHeading" },
      { anchor: "watchlist", labelKey: "settings.stonks.watchlistHeading" },
    ],
  },
  hasDashboardWidget: true,
  isNavVisible: (ctx) => {
    if (ctx.ownDataLoading) return "loading";
    return (ctx.ownDataCount ?? 0) > 0;
  },
  useOwnDataCount: useTickersCount,
};
