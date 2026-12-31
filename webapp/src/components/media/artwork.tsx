"use client";

import { useEffect, useState, type ReactNode } from "react";

/** A cover that did not load is asked for again after these waits: a station keeps its picture for hours. */
export const COVER_AGAIN_MS = [10_000, 60_000, 300_000];

/** A cover, or what stands in for it when there is none or it cannot be loaded. */
export function Artwork({ src, className, children }: { src?: string | null; className: string; children: ReactNode }) {
  const [failed, setFailed] = useState<{ src: string; times: number; waiting: boolean }>();
  const mine = failed?.src === src ? failed : undefined;
  const wait = mine?.waiting ? COVER_AGAIN_MS[mine.times - 1] : undefined;
  useEffect(() => {
    if (wait === undefined) return;
    const timer = setTimeout(() => setFailed((was) => was && { ...was, waiting: false }), wait);
    return () => clearTimeout(timer);
  }, [src, wait]);
  if (!src || mine?.waiting) return children;
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      className={className}
      onError={() => setFailed({ src, times: (mine?.times ?? 0) + 1, waiting: true })}
    />
  );
}
