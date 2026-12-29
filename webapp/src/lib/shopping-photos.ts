/**
 * The product photos the service worker keeps for the shop (public/sw.js,
 * PHOTO_CACHE). They are the family's: signing out takes them off the device.
 */
export const SHOPPING_PHOTO_CACHE = "tiedenwerk-shopping-photos";

export function forgetShoppingPhotos(): void {
  // No Cache Storage on a plain http address, and none in the server's render.
  if (typeof caches === "undefined") return;
  void caches.delete(SHOPPING_PHOTO_CACHE).catch(() => {});
}
