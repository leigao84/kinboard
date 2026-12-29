"use client";

import { ShoppingItemSheet } from "@/components/shopping/shopping-item-sheet";
import type { ItemPatch } from "@/components/shopping/use-shopping-actions";
import { useSaveToCatalog } from "@/hooks/use-item-catalog";
import { useShowSaved } from "@/hooks/use-show-saved";
import type { OfflineShoppingItem } from "@/hooks/use-offline-shopping";

export interface EditItemProps {
  item: OfflineShoppingItem;
  intlLocale: string;
  onSave: (item: OfflineShoppingItem, patch: ItemPatch) => Promise<boolean>;
  onDelete: (item: OfflineShoppingItem) => void;
  onClose: () => void;
}

/** The item sheet of /shopping, without the picture search. */
export function EditItem({ item, intlLocale, onSave, onDelete, onClose }: EditItemProps) {
  const saveToCatalog = useSaveToCatalog();
  const showSaved = useShowSaved();
  const save = async (changed: OfflineShoppingItem, patch: ItemPatch) => {
    const ok = await onSave(changed, patch);
    if (ok) showSaved(changed.id);
    // As on /shopping: a category picked by hand teaches the catalogue.
    if (ok && patch.category && changed.catalog_item_id) {
      saveToCatalog.mutate({ name: changed.name, category: patch.category, source: "custom" });
    }
    return ok;
  };
  return <ShoppingItemSheet item={item} intlLocale={intlLocale} onOpenChange={(open) => !open && onClose()} onSave={save} onDelete={onDelete} />;
}
