"use client";

import { useCallback } from "react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/lib/db/client";
import { useFamilyStore } from "@/stores/family-store";
import { showUndoToast } from "@/lib/undo-toast";
import { queryKeys } from "@/hooks/use-queries";
import type { useOfflineShopping, OfflineShoppingItem } from "@/hooks/use-offline-shopping";
import type { CatalogSearchResult } from "@/hooks/use-item-catalog";
import type { ScannedItem } from "@/components/shopping/barcode-scanner-dialog";
import { detectCategory } from "@/lib/shopping-categories";
import { planTypedMerge, type Quantity } from "@/lib/shopping-merge";
import { itemFromInput, renameUnlinks, restoredRowForUndo, UNLINKED } from "@/lib/shopping-list";
import { abortAfter, isUnanswered } from "@/lib/shopping-sync";
import { canReachServer } from "@/lib/server-connection";
import { bringSpecification } from "@/lib/bring-spec";
import { useBringSettings } from "@/hooks/use-bring";

type Shopping = ReturnType<typeof useOfflineShopping>;

export interface ShoppingMessages {
  addFailed: string;
  toggleFailed: string;
  deleteFailed: string;
  updateFailed: string;
  itemDeleted: string;
  /** The typed item was on the list already; `amount` when it grew. */
  alreadyOnList: (name: string, amount: Quantity | null) => string;
  cleared: (count: number) => string;
  clearedPartial: (deleted: number, total: number) => string;
  undo: string;
  undoFailed: string;
}

export type ItemPatch = Partial<Pick<OfflineShoppingItem, "name" | "quantity" | "unit" | "category" | "notes" | "image_url">>;

/** A catalogue entry with a picture whose name matches what was typed. */
function catalogMatch(name: string, results: readonly CatalogSearchResult[]) {
  const wanted = name.toLowerCase().trim();
  return results.find((result) => {
    if (!result.thumbnail_url && !result.image_url) return false;
    const candidate = result.name.toLowerCase().trim();
    return candidate === wanted || wanted.includes(candidate) || candidate.includes(wanted);
  });
}

/**
 * Everything both shopping pages do to the list — add, tick, edit, delete,
 * clear the ticked ones, and undo — in one place, so /shopping and
 * /einkaufen cannot drift apart again. `changed` is called after each change
 * that went through (the pages pass their Bring! link's `changed`).
 */
export function useShoppingActions({
  shopping,
  messages,
  changed,
  done,
}: {
  shopping: Shopping;
  messages: ShoppingMessages;
  /** After every change that reached the server. */
  changed: () => void;
  /** A little feedback once a change went through (the shop app vibrates). */
  done?: () => void;
}) {
  const { items, createItem, updateItem, updateIfUnchanged, deleteItem } = shopping;
  const queryClient = useQueryClient();
  // Two-way sync unless switched off, as the server reads it (bring-sync.ts).
  const { data: bringSettings } = useBringSettings();
  const twoWay = bringSettings?.twoWaySync !== false;
  const { family } = useFamilyStore();

  // A change that waits in the queue tells Bring! once it has been sent
  // (use-bring-link.ts, onQueueDrained).
  const after = useCallback(({ sent }: { sent: boolean }) => {
    if (sent) changed();
    done?.();
  }, [changed, done]);

  /**
   * Typed although it is on the list: the amount goes into the item that is
   * there. False when it has to be added as an item of its own — also out of
   * reach of the server, where nobody can say what the others have done to
   * the item meanwhile.
   */
  const addToExisting = async (added: Quantity & { name: string; notes: string | null }): Promise<boolean> => {
    const plan = planTypedMerge(items.filter((i) => i._syncStatus === "synced"), added);
    if (!plan) return false;
    const { item, amount } = plan;
    const grew = added.quantity !== null;
    const update = {
      ...amount,
      // As in `save`: what Bring! was told before, so the sync sees the change as made here.
      ...(grew && item.bring_item_id && item.bring_spec == null ? { bring_spec: bringSpecification(item) } : {}),
    };
    // Written without a new amount too: it makes sure nobody has bought or deleted the item since.
    if (!(await updateIfUnchanged.mutateAsync({ id: item.id, seen: item, update }))) return false;
    after({ sent: true });
    if (!grew) {
      toast(messages.alreadyOnList(item.name, null));
      return true;
    }
    showUndoToast({
      message: messages.alreadyOnList(item.name, amount),
      undoLabel: messages.undo,
      errorMessage: messages.undoFailed,
      onUndo: async () => {
        const before = { quantity: item.quantity, unit: item.unit };
        if (!(await updateIfUnchanged.mutateAsync({ id: item.id, seen: { ...item, ...amount }, update: before }))) {
          throw new Error("The item has changed since");
        }
        changed();
      },
    });
    return true;
  };

  /** One typed line, read from the line alone (see itemFromInput). */
  const addText = async (text: string, catalog: readonly CatalogSearchResult[] = []): Promise<boolean> => {
    const parsed = itemFromInput(text);
    if (!parsed) return false;
    const match = catalogMatch(parsed.name, catalog);
    try {
      if (await addToExisting(parsed)) return true;
      const result = await createItem.mutateAsync({
        ...parsed,
        image_url: match ? match.thumbnail_url || match.image_url || null : null,
        catalog_item_id: match?.id ?? null,
      });
      after(result);
      return true;
    } catch {
      toast.error(messages.addFailed);
      return false;
    }
  };

  /**
   * A catalogue suggestion picked from the list under the field. `typed` is
   * what was in the field: an amount or a note typed with the name
   * ("2 Milch fettarm") goes with the picked item.
   */
  const addSuggestion = async (suggestion: CatalogSearchResult, typed = ""): Promise<boolean> => {
    const name = suggestion.name.trim();
    if (!name) return false;
    const extra = itemFromInput(typed);
    const amount = { quantity: extra?.quantity ?? null, unit: extra?.unit ?? null, notes: extra?.notes ?? null };
    try {
      if (await addToExisting({ name, ...amount })) return true;
      const result = await createItem.mutateAsync({
        name,
        category: suggestion.category || detectCategory(name),
        ...amount,
        image_url: suggestion.thumbnail_url || suggestion.image_url || null,
        catalog_item_id: suggestion.id,
      });
      after(result);
      return true;
    } catch {
      toast.error(messages.addFailed);
      return false;
    }
  };

  /**
   * What the barcode scanner found. Each package held up is one to buy, so it
   * counts as one, and the same product scanned again (same name, brand and
   * size) makes it two. A bare "Milch" typed twice stays one: that is the
   * same wish said again. Throws on failure so the scanner keeps the product up.
   */
  const addScanned = async (item: ScannedItem) => {
    const added = { name: item.name, quantity: 1, unit: "Stück", notes: item.notes };
    let result;
    try {
      if (await addToExisting(added)) return;
      result = await createItem.mutateAsync({
        ...added,
        category: item.category,
        image_url: item.image_url,
        catalog_item_id: item.catalog_item_id,
      });
    } catch (err) {
      toast.error(messages.addFailed);
      throw err;
    }
    after(result);
  };

  const toggle = async (item: OfflineShoppingItem) => {
    try {
      after(await updateItem.mutateAsync({ id: item.id, checked: !item.checked }));
    } catch {
      toast.error(messages.toggleFailed);
    }
  };

  /**
   * The item sheet's changes. An item linked to Bring! before anything about
   * its amount was agreed (`bring_spec` still empty, i.e. before the first
   * sync since that column exists) records what it had until now as agreed,
   * so the sync sees the change as made here and sends it.
   */
  /** `failMessage`: the one toast a failed save shows (default: the generic one). */
  const save = async (item: OfflineShoppingItem, patch: ItemPatch, failMessage = messages.updateFailed): Promise<boolean> => {
    const update: ItemPatch & {
      bring_item_id?: string | null;
      bring_checked?: boolean | null;
      bring_list_id?: string | null;
      bring_spec?: string | null;
    } = { ...patch };
    const amountOrNoteChanged =
      ("quantity" in patch && patch.quantity !== item.quantity) ||
      ("unit" in patch && patch.unit !== item.unit) ||
      ("notes" in patch && patch.notes !== item.notes);
    if (renameUnlinks(item, patch.name, twoWay)) {
      // A new name is a new item for Bring!: see renameUnlinks.
      Object.assign(update, UNLINKED);
    } else if (amountOrNoteChanged && item.bring_item_id && item.bring_spec == null) {
      // Linked before anything was agreed (before migration 127): record this
      // row's own previous value as the baseline. The sync then sees the edit
      // as made here and sends it — over a differing value in Bring! too,
      // which is right for a change the user just made by hand.
      update.bring_spec = bringSpecification(item);
    }
    try {
      after(await updateItem.mutateAsync({ id: item.id, ...update }));
      return true;
    } catch {
      toast.error(failMessage);
      return false;
    }
  };

  /**
   * Put deleted items back. Where the server has deleted the row, it goes back
   * under its own id (unlinked from Bring!, see restoredRowForUndo). Where the
   * delete is still waiting in the queue, or was never needed, the item is
   * added again as a new one — content, not identity, so that delete can never
   * reach it.
   */
  const restore = async (deleted: { item: OfflineShoppingItem; sent: boolean }[]) => {
    const back = deleted.filter((d) => d.sent).map((d) => d.item);
    let sent = false;
    if (back.length > 0) {
      const { error, status } = canReachServer()
        ? await createClient().from("shopping_items").insert(back.map((i) => restoredRowForUndo(i)) as never).abortSignal(abortAfter(5_000))
        : { error: null, status: 0 };
      if (isUnanswered(status)) {
        // Out of reach since: one by one through the queue, under the same
        // ids, so it does not matter whether they did arrive.
        for (const i of back) await createItem.mutateAsync(restoredRowForUndo(i));
      } else if (error) throw error;
      else sent = true;
    }
    for (const { item: i } of deleted.filter((d) => !d.sent)) {
      const result = await createItem.mutateAsync({
        name: i.name,
        checked: i.checked,
        category: i.category,
        quantity: i.quantity,
        unit: i.unit,
        notes: i.notes,
        image_url: i.image_url,
        catalog_item_id: i.catalog_item_id,
        recipe_id: i.recipe_id,
        added_by: i.added_by,
      });
      sent ||= result.sent;
    }
    if (family?.id) await queryClient.invalidateQueries({ queryKey: queryKeys.shoppingItems(family.id) });
    if (sent) changed();
  };

  const remove = async (item: OfflineShoppingItem): Promise<boolean> => {
    let result;
    try {
      result = await deleteItem.mutateAsync(item.id);
    } catch {
      toast.error(messages.deleteFailed);
      return false;
    }
    after(result);
    const deleted = [{ item, sent: result.sent }];
    showUndoToast({
      message: messages.itemDeleted,
      undoLabel: messages.undo,
      errorMessage: messages.undoFailed,
      onUndo: () => restore(deleted),
    });
    return true;
  };

  /**
   * "Erledigte löschen": every ticked item, with an undo. It used to delete
   * them all at once with neither, and shopping items have no recycle bin.
   * Whether all of them are gone (or will be, once the queue is sent).
   */
  const clearChecked = async (): Promise<boolean> => {
    const ticked = items.filter((i) => i.checked);
    if (ticked.length === 0) return true;
    const gone: { item: OfflineShoppingItem; sent: boolean }[] = [];
    for (const item of ticked) {
      try {
        const { sent } = await deleteItem.mutateAsync(item.id);
        gone.push({ item, sent });
      } catch {
        // The rest still go; the toast says how many.
      }
    }
    if (gone.length > 0) after({ sent: gone.some((d) => d.sent) });
    if (gone.length < ticked.length) toast.error(messages.clearedPartial(gone.length, ticked.length));
    if (gone.length === 0) return false;
    showUndoToast({
      message: messages.cleared(gone.length),
      undoLabel: messages.undo,
      errorMessage: messages.undoFailed,
      onUndo: () => restore(gone),
    });
    return gone.length === ticked.length;
  };

  return { addText, addSuggestion, addScanned, toggle, save, remove, clearChecked };
}
