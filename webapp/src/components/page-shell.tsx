"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { isNoNavPath } from "@/lib/shell-paths";
import { RouteTransition } from "@/components/route-transition";

/**
 * Every page's frame. `top` is drawn above the page, inside the top safe
 * area and outside the route transition, so it stays put while pages change
 * under it: the safety banner and a finished timer (providers.tsx).
 */
export function PageShell({ children, top }: { children: ReactNode; top?: ReactNode }) {
  const pathname = usePathname();
  const hasNav = !isNoNavPath(pathname);

  return (
    // .page-shell adds the top safe area above every page, once (globals.css).
    <div className="page-shell" style={hasNav ? { paddingBottom: "var(--nav-spacing)" } : undefined}>
      {top}
      <RouteTransition>{children}</RouteTransition>
    </div>
  );
}
