"use client";

import { EllipsisVertical } from "lucide-react";
import { useTranslations } from "next-intl";
import { onDemand, usePreload } from "@/components/on-demand-part";
import { OnDemandModule } from "@/lib/on-demand";
import type { StoreMenuProps } from "./store-menu";

/**
 * What a shopping trip may do without, fetched once the list is on the screen,
 * and kept from then on: it works without a network too. A miss never reloads
 * the page, which may be all somebody in a shop has.
 */
const keep = { reloadWhenGone: false };
const menu = new OnDemandModule(() => import("./store-menu").then((m) => m.StoreMenu), keep);
const editItem = new OnDemandModule(() => import("./edit-item").then((m) => m.EditItem), keep);
const scanner = new OnDemandModule(() => import("@/components/shopping/barcode-scanner-dialog").then((m) => m.BarcodeScannerDialog), keep);

export function usePreloadStoreTools(): void {
  usePreload(editItem, true);
  usePreload(scanner, true);
}

/** The three dots are there from the start; a tap before the menu is loaded opens it when it is. */
function WaitingMenu({ onOpenChange }: StoreMenuProps) {
  const t = useTranslations("einkaufen");
  return (
    <button
      type="button"
      onClick={() => onOpenChange(true)}
      aria-haspopup="menu"
      aria-label={t("more")}
      className="flex size-12 shrink-0 items-center justify-center rounded-full"
      data-testid="einkaufen-more"
    >
      <EllipsisVertical className="size-5" aria-hidden="true" />
    </button>
  );
}

export const StoreMenu = onDemand(menu, WaitingMenu);
export const EditItem = onDemand(editItem);
export const Scanner = onDemand(scanner);
