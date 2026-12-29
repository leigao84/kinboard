/**
 * One change to the shopping list on its way to the server, and the list as
 * it looks with the changes that have not arrived yet.
 *
 * Both ways a change is sent use `sendShoppingChange`: straight away, and from
 * the offline queue. Sending one twice is harmless, which is what makes it
 * safe to send it again when the answer got lost: a new item carries the id
 * the phone gave it, and an edit or a delete names the row it means.
 */

import { createClient } from "@/lib/db/client";
import { getFamilyToken } from "@/lib/db/family-token";
import type { ShoppingItem, TableInsert, TableUpdate } from "@/types/database";
import type { OfflineQueueOperation, SyncStatus } from "@/types/offline";

export type SendResult =
  /** The server has it. `row`: the item, when this made it. */
  | { kind: "done"; row?: ShoppingItem }
  /** An edit of an item that is no longer there. */
  | { kind: "gone" }
  /** Nobody answered, so it may or may not have arrived: keep it and send it again. */
  | { kind: "unanswered"; error: string }
  /** The server said no. */
  | { kind: "refused"; error: string };

/**
 * Whether a status means the request never got an answer from the app: 0 is a
 * request that failed or was given up, the rest is a proxy in front of a
 * server it cannot reach either (52x and 530 are Cloudflare's).
 */
export function isUnanswered(status: number): boolean {
  return status === 0 || (status >= 502 && status <= 504) || (status >= 520 && status <= 530);
}

/** Aborts after `ms`. AbortSignal.timeout, which older wall-screen browsers lack. */
export function abortAfter(ms: number): AbortSignal {
  const abort = new AbortController();
  setTimeout(() => abort.abort(), ms);
  return abort.signal;
}

/** The id of the item a queued change is about, as it is shown on this device. */
export function shownItemId(op: Pick<OfflineQueueOperation, "id" | "data">): string {
  return op.data.serverId || op.data.localId || op.id;
}

/** The same item's id in the database. Before 1.52 a new item's id was queued as `local_<uuid>`. */
const rowId = (op: Pick<OfflineQueueOperation, "id" | "data">) => shownItemId(op).replace(/^local_/, "");

/** What an item has to look like still for an edit to be made. */
export type ItemAsSeen = Pick<ShoppingItem, "name" | "quantity" | "unit" | "notes">;

/**
 * Send one change. `deviceId` marks a new item as added here, so this screen
 * is not told about it. With `onlyIf` an edit is made only while the item is
 * open and as it was seen, in one step in the database; otherwise the answer
 * is "gone". Adding to an amount needs that: two people adding at the same
 * moment would each write their own sum.
 */
export async function sendShoppingChange(
  op: Pick<OfflineQueueOperation, "id" | "type" | "familyId" | "data" | "laterChanges">,
  { timeoutMs, deviceId, onlyIf }: { timeoutMs: number; deviceId?: string; onlyIf?: ItemAsSeen },
): Promise<SendResult> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Raced, not only aborted: the family token may have to be fetched first,
  // and that request does not know this signal. Once aborted, nothing goes
  // out any more.
  const timeout = new Promise<SendResult>((resolve) => {
    timer = setTimeout(() => {
      abort.abort();
      resolve({ kind: "unanswered", error: "no answer in time" });
    }, timeoutMs);
  });
  try {
    return await Promise.race([request(op, abort.signal, deviceId, onlyIf), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function request(
  op: Parameters<typeof sendShoppingChange>[0],
  signal: AbortSignal,
  deviceId: string | undefined,
  onlyIf: ItemAsSeen | undefined,
): Promise<SendResult> {
  // Without a token the request would run anonymously, where an update or a
  // delete touches no row and still answers "fine".
  const token = await getFamilyToken().catch(() => null);
  if (!token || signal.aborted) return { kind: "unanswered", error: "no session" };

  const items = () => createClient().from("shopping_items");
  const id = rowId(op);
  const failed = ({ status, error }: { status: number; error: { message: string } }): SendResult =>
    isUnanswered(status) ? { kind: "unanswered", error: error.message } : { kind: "refused", error: error.message };
  const update = (payload: Record<string, unknown>) => {
    let rows = items().update(payload as TableUpdate<"shopping_items">).eq("id", id);
    if (onlyIf) {
      rows = rows.eq("name", onlyIf.name).not("checked", "is", true);
      for (const column of ["quantity", "unit", "notes"] as const) {
        const seen = onlyIf[column];
        rows = seen === null ? rows.is(column, null) : rows.eq(column, seen);
      }
    }
    return rows.select().abortSignal(signal);
  };

  if (op.type === "delete") {
    const result = await items().delete().eq("id", id).abortSignal(signal);
    return result.error ? failed(result) : { kind: "done" };
  }
  if (op.type === "update") {
    const result = await update(op.data.payload);
    if (result.error) return failed(result);
    return result.data.length > 0 ? { kind: "done" } : { kind: "gone" };
  }
  const result = await items()
    .upsert(
      // Queued by this app's own code as a shopping_items row and read back
      // from IndexedDB, so typed only as a record.
      { ...op.data.payload, id, family_id: op.familyId, source_device_id: deviceId ?? null } as TableInsert<"shopping_items">,
      { onConflict: "id", ignoreDuplicates: true },
    )
    .select()
    .abortSignal(signal);
  if (result.error) return failed(result);
  if (result.data.length > 0) return { kind: "done", row: result.data[0] };
  // It had arrived the first time. What was changed on it since has not.
  if (op.laterChanges) {
    const later = await update(op.laterChanges);
    if (later.error) return failed(later);
  }
  return { kind: "done" };
}

/** The rows with one change applied. Applying a change that is already in there changes nothing. */
export function applyShoppingChange(
  rows: readonly ShoppingItem[],
  op: Pick<OfflineQueueOperation, "id" | "type" | "familyId" | "timestamp" | "data">,
): ShoppingItem[] {
  const id = shownItemId(op);
  switch (op.type) {
    case "delete":
      return rows.filter((row) => row.id !== id);
    case "update":
      return rows.map((row) => (row.id === id ? { ...row, ...op.data.payload } : row));
    case "create": {
      if (rows.some((row) => row.id === id)) return [...rows];
      const row: ShoppingItem = {
        name: "",
        checked: false,
        category: null,
        quantity: null,
        unit: null,
        notes: null,
        image_url: null,
        catalog_item_id: null,
        recipe_id: null,
        added_by: null,
        bring_item_id: null,
        bring_checked: null,
        bring_list_id: null,
        bring_spec: null,
        source_device_id: null,
        created_at: new Date(op.timestamp).toISOString(),
        ...op.data.payload,
        id,
        family_id: op.familyId,
      };
      return [row, ...rows];
    }
  }
}

/** Shopping item as the pages show it: with where it stands on its way to the server. */
export interface OfflineShoppingItem extends ShoppingItem {
  _syncStatus: SyncStatus;
}

/**
 * The list to show: the server's rows with every change still in the queue on
 * top. Fetching the list again therefore never takes back a tick that has not
 * been sent yet. A delete that failed for good shows its item again, marked,
 * because the item is still there for everybody else.
 */
export function withQueuedChanges(
  serverRows: readonly ShoppingItem[],
  operations: readonly OfflineQueueOperation[],
): OfflineShoppingItem[] {
  const status = new Map<string, SyncStatus>();
  let rows: ShoppingItem[] = [...serverRows];
  for (const op of [...operations].sort((a, b) => a.timestamp - b.timestamp)) {
    const failed = op.status === "failed";
    const id = shownItemId(op);
    if (failed || !status.has(id)) status.set(id, failed ? "error" : "pending");
    if (failed && op.type === "delete") continue;
    rows = applyShoppingChange(rows, op);
  }
  return rows.map((row) => ({ ...row, _syncStatus: status.get(row.id) ?? "synced" }));
}
