import { openOfflineDB } from "@/lib/offline-db";
import { forgetPages } from "@/lib/page-memory";
import { forgetShoppingPhotos } from "@/lib/shopping-photos";
import { OFFLINE_STORES } from "@/types/offline";

/*
  What this browser keeps of the family it belongs to, and how it goes when
  the device leaves or was removed. How the device looks and behaves stays:
  theme, text size, animations, language, favourites in the bar, game scores.
*/

/** Whole keys, or everything that starts with them (they end in a separator). */
const FAMILY_KEYS = [
  // localStorage
  "tiedenwerk:todos:person:",
  "tiedenwerk.cooking.",
  "tiedenwerk-safety-reading:",
  "tiedenwerk-burglar-reading:",
  "tiedenwerk-notification-banners:",
  "tiedenwerk:home-automation:tab",
  // The family store before it moved to a cookie (providers.tsx).
  "family-calendar-storage",
  // sessionStorage
  "tiedenwerk_layout_draft:",
  "tiedenwerk_layout_dropped:",
  "tiedenwerk_settings_unlock",
  "tiedenwerk_settings_search",
  "tiedenwerk_setup_feed",
] as const;

export function isFamilyKey(key: string): boolean {
  return FAMILY_KEYS.some((known) => (/[:.]$/.test(known) ? key.startsWith(known) : key === known));
}

function forgetKeys(storage: Storage) {
  for (const key of Object.keys(storage)) if (isFamilyKey(key)) storage.removeItem(key);
}

/** Changes made without reception, waiting to be sent; each row names its family. */
const WAITING = [OFFLINE_STORES.QUEUE, OFFLINE_STORES.LOCAL_ITEMS];

async function writeOffline(stores: string[], write: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openOfflineDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, "readwrite");
    for (const store of stores) write(tx.objectStore(store));
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  }).finally(() => db.close());
}

/** Faces, recipe and note pictures the service worker keeps beside the app's own files (public/sw.js). */
async function forgetPictures(): Promise<void> {
  if (typeof caches === "undefined") return;
  for (const name of await caches.keys()) {
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const { pathname, searchParams } = new URL(request.url);
      if (pathname.startsWith("/storage/") || searchParams.get("url")?.startsWith("/storage/")) await cache.delete(request);
    }
  }
}

/** Longer than any of it takes; a locked database must not keep somebody in the family. */
const LIMIT_MS = 2_000;

/**
 * Wait for it before a page load: what is still being deleted then is not.
 * Never rejects. Leaving loses the changes that were waiting to be sent, as
 * before. A device that was removed or signed out may be let in again, so it
 * keeps them (`keepWaiting`) until it joins: `forgetOthersWaiting`.
 */
export async function forgetFamily({ keepWaiting = false } = {}): Promise<void> {
  forgetShoppingPhotos();
  forgetPages();
  for (const storage of ["localStorage", "sessionStorage"] as const) {
    try {
      forgetKeys(window[storage]);
    } catch {
      // Storage blocked: nothing was kept in it either.
    }
  }
  const stores = Object.values(OFFLINE_STORES).filter((store) => !keepWaiting || !(WAITING as string[]).includes(store));
  const slow = Promise.allSettled([writeOffline(stores, (store) => store.clear()), forgetPictures()]);
  await Promise.race([slow, new Promise((resolve) => setTimeout(resolve, LIMIT_MS))]);
}

/** In a family (again): changes left over from any other one go, unsent. */
export async function forgetOthersWaiting(familyId: string): Promise<void> {
  await writeOffline(WAITING, (store) => {
    store.openCursor().onsuccess = (event) => {
      const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
      if (!cursor) return;
      if ((cursor.value as { familyId?: string }).familyId !== familyId) cursor.delete();
      cursor.continue();
    };
  }).catch(() => {
    // No IndexedDB here: nothing was waiting either.
  });
}
