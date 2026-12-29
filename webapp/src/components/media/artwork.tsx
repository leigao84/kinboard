"use client";

import { useState, type ReactNode } from "react";

/** A cover, or what stands in for it when there is none or it cannot be loaded. */
export function Artwork({ src, className, children }: { src?: string | null; className: string; children: ReactNode }) {
  const [failed, setFailed] = useState<string>();
  if (!src || failed === src) return children;
  return <img src={src} alt="" loading="lazy" className={className} onError={() => setFailed(src)} />;
}
