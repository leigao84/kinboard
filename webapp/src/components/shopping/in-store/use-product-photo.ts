"use client";

import { useState } from "react";

/**
 * An item's photo, or null when it has none or it could not be loaded: then
 * the item looks like one without a photo. Tried again once the server is back.
 */
export function useProductPhoto(url: string | null | undefined, isOnline: boolean) {
  const [failed, setFailed] = useState<string | null>(null);
  const [wasOnline, setWasOnline] = useState(isOnline);
  if (wasOnline !== isOnline) {
    setWasOnline(isOnline);
    if (isOnline) setFailed(null);
  }
  return { src: url && url !== failed ? url : null, onError: () => setFailed(url ?? null) };
}
