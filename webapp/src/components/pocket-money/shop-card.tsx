"use client";

import { useTranslations } from "next-intl";
import { ChevronRight, ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useShopPrices } from "@/hooks/use-point-rewards";
import { CreatureAvatar } from "./creature-avatar";
import {
  SHOP_SLOTS,
  effectiveStyle,
  isDrawnStyle,
  priceOf,
  shopItem,
  shopSuggestions,
  type AvatarStyle,
  type CreatureLook,
  type DrawnStyle,
} from "@/lib/pocket-money/creatures";
import type { AvatarTier } from "@/lib/pocket-money/types";

/**
 * The shop, folded into one card on the Rewards page: what the creature wears
 * from it, three things it might buy next, and "See all", which opens the
 * whole shop in a sheet. Folded because on a phone its 21 cards would be two
 * thirds of the page, with the rewards somewhere below them.
 * Tapping a suggestion opens the sheet too -- the buying happens there, with
 * the shop's own confirm.
 */
export function ShopCard({
  name,
  species,
  tier,
  style,
  look,
  owned,
  available,
  showIdeas = true,
  onOpen,
}: {
  /** The creature's name, or the child's. */
  name: string;
  species: string;
  tier: AvatarTier;
  style: AvatarStyle | string;
  /** The child's own look (readLook with `owned`), not the festival's. */
  look: CreatureLook;
  owned: ReadonlySet<string>;
  available: number;
  showIdeas?: boolean;
  onOpen: () => void;
}) {
  const t = useTranslations("rewardsPage");
  const tShop = useTranslations("shop");
  const prices = useShopPrices();
  const itemName = (id: string) => tShop(`items.${id}` as never);
  const worn = SHOP_SLOTS.map((slot) => look[slot]).filter((id): id is string => Boolean(shopItem(id)) && owned.has(id as string));
  const ideas = shopSuggestions(owned, prices, available);
  const shown = effectiveStyle(species, style);
  const previewStyle: DrawnStyle = isDrawnStyle(shown) ? shown : "gumdrop";
  const previewTier = Math.max(tier, 5) as AvatarTier;

  return (
    <Card className="space-y-4 p-4" data-testid="shop-card">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <ShoppingBag className="size-5 text-month-primary" aria-hidden="true" />
          {t("shopCardTitle")}
        </h2>
        <Button variant="outline" className="min-h-11 gap-1 lg:text-base" onClick={onOpen} data-testid="shop-open">
          {t("shopSeeAll")}
          <ChevronRight className="size-4" aria-hidden="true" />
        </Button>
      </div>

      {worn.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-sm font-medium text-muted-foreground lg:text-base">{t("shopCardWearing")}</p>
          <ul className="flex flex-wrap gap-2">
            {worn.map((id) => (
              <li key={id} className="rounded-full bg-month-primary/10 px-3 py-1 text-sm font-medium lg:text-base">
                {itemName(id)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {showIdeas && ideas.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-sm font-medium text-muted-foreground lg:text-base">{t("shopCardIdeas")}</p>
          <ul className="grid grid-cols-3 gap-2">
            {ideas.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={onOpen}
                  className="flex w-full flex-col items-center gap-1 rounded-xl border border-border/70 p-2 text-center transition hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-month-primary/50"
                  data-testid="shop-idea"
                >
                  <CreatureAvatar
                    species={species}
                    tier={previewTier}
                    style={previewStyle}
                    look={{ ...look, [item.slot]: item.id }}
                    size={72}
                    animated={false}
                    label={tShop("previewAria", { name, item: itemName(item.id) })}
                  />
                  <span className="text-sm font-semibold leading-tight lg:text-base">{itemName(item.id)}</span>
                  <span className="text-sm tabular-nums text-month-primary lg:text-base">
                    <span aria-hidden="true">⭐ </span>
                    {tShop("price", { count: priceOf(item, prices) })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
