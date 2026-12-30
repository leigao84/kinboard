import { Music } from "lucide-react";
import type { SurfacePlugin } from "../types";
import { useMediaPlayersCount } from "@/hooks/use-nav-summary";

export const mediaPlugin: SurfacePlugin = {
  id: "media",
  navItem: {
    href: "/media",
    icon: Music,
    labelKey: "media",
    order: 170,
    overview: { group: "leisure", order: 20 },
  },
  settings: {
    page: "media-players",
    category: "connections",
    order: 10,
    labelKey: "media.settingsTitle",
    descriptionKey: "media.settingsDescription",
  },
  hasDashboardWidget: true,
  isNavVisible: (ctx) => {
    if (ctx.ownDataLoading) return "loading";
    return (ctx.ownDataCount ?? 0) > 0;
  },
  useOwnDataCount: useMediaPlayersCount,
};
