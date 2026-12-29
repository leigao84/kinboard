import { Music } from "lucide-react";
import type { SurfacePlugin } from "../types";
import { useMediaPlayersCount } from "@/hooks/use-media-players";

export const mediaPlugin: SurfacePlugin = {
  id: "media",
  navItem: { href: "/media", icon: Music, labelKey: "media" },
  hasDashboardWidget: true,
  isNavVisible: (ctx) => {
    if (ctx.ownDataLoading) return "loading";
    return (ctx.ownDataCount ?? 0) > 0;
  },
  useOwnDataCount: useMediaPlayersCount,
};
