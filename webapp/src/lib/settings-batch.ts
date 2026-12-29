import type { createClient } from "@/lib/db/client";

/**
 * The settings a screen reads, asked for together.
 *
 * Each `useSetting` is a query of its own, so that a change to one setting
 * reads that one again. Read one request at a time, though, a page load asked
 * for fifteen to thirty of them, on plain http over the five connections the
 * browser has left beside the live stream. The reads that start together go
 * out as one request here, and each query gets its own answer.
 *
 * A first read goes out at the end of the step that asked, with everything
 * else that render mounted, and not after a timer: while a page
 * starts, a timer of a few milliseconds waits behind hundreds of milliseconds
 * of drawing, and the page would show its data before it knows how.
 *
 * A setting read before is on the screen already, and is read again by a timer
 * of its own (a poll, a retry) or in a row of invalidations. Those are
 * collected for a moment, so they stay one request.
 *
 * A request that fails fails for every setting in it; each query then retries
 * as it always did.
 */

type Db = ReturnType<typeof createClient>;

/** How long to collect settings that are read again. */
const COLLECT_MS = 10;

interface Waiting {
  resolve: (row: { value: unknown } | null) => void;
  reject: (error: unknown) => void;
}

/** By family: what is being collected for the next request. */
const collecting = new Map<string, Map<string, Waiting[]>>();
/** Every setting asked for before, by family and key. */
const askedBefore = new Set<string>();

async function send(db: Db, familyId: string, batch: Map<string, Waiting[]>): Promise<void> {
  // Sent already: several of its settings were first reads, or the timer came after one.
  if (collecting.get(familyId) !== batch) return;
  collecting.delete(familyId);
  try {
    const { data, error } = await db
      .from("settings")
      .select("key,value")
      .eq("family_id", familyId)
      .in("key", [...batch.keys()]);
    if (error) throw error;
    const rows = new Map((data ?? []).map((row) => [row.key, row]));
    for (const [key, waiting] of batch) for (const { resolve } of waiting) resolve(rows.get(key) ?? null);
  } catch (error) {
    for (const waiting of batch.values()) for (const { reject } of waiting) reject(error);
  }
}

/** One setting's stored value, or `defaultValue` when the family has no row for it. */
export async function readSettingTogether<T>(db: Db, familyId: string, key: string, defaultValue: T): Promise<T> {
  const row = await new Promise<{ value: unknown } | null>((resolve, reject) => {
    let batch = collecting.get(familyId);
    if (!batch) {
      batch = new Map();
      collecting.set(familyId, batch);
      setTimeout(() => void send(db, familyId, started), COLLECT_MS);
    }
    const started = batch;
    const id = `${familyId}/${key}`;
    if (!askedBefore.has(id)) {
      askedBefore.add(id);
      queueMicrotask(() => void send(db, familyId, started));
    }
    batch.set(key, [...(batch.get(key) ?? []), { resolve, reject }]);
  });
  return row ? (row.value as T) : defaultValue;
}
