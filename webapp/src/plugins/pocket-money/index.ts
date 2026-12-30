import { PiggyBank } from "lucide-react";
import type { SurfacePlugin } from "../types";
import { usePocketMoneyAccountsCount } from "@/hooks/use-nav-summary";

export const pocketMoneyPlugin: SurfacePlugin = {
  id: "pocket-money",
  navItem: {
    href: "/pocket-money",
    icon: PiggyBank,
    labelKey: "pocketMoney",
    order: 140,
    overview: { group: "family", order: 60 },
  },
  settings: {
    category: "family",
    order: 90,
    labelKey: "settings.itemPocketMoneyLabel",
    descriptionKey: "settings.itemPocketMoneyDescription",
    sections: [
      { anchor: "currency", labelKey: "settings.pocketMoney.currencyLabel" },
    ],
  },
  hasDashboardWidget: true,
  isNavVisible: (ctx) => {
    if (ctx.ownDataLoading) return "loading";
    return (ctx.ownDataCount ?? 0) > 0;
  },
  useOwnDataCount: usePocketMoneyAccountsCount,
};
