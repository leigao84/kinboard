"use client";

import type { ReactNode } from "react";
import { DesktopNav } from "@/components/desktop-nav";
import { MobileNav } from "@/components/mobile-nav";
import { offerNavigation } from "@/lib/shell-navigation";

offerNavigation(
  <>
    <MobileNav />
    <DesktopNav />
  </>,
);

/**
 * The layout of a part of the app that has the navigation bars. It draws
 * nothing itself: having this file in a page's first load is what hands the
 * bars to the shell (lib/shell-navigation.ts). Every page but those in
 * NO_NAV_PATHS has it (e2e/first-load-imports.spec.ts).
 */
export function WithNavigation({ children }: { children?: ReactNode }) {
  return <>{children}</>;
}
