"use client";

import { useTheme } from "next-themes";
import { useTranslations } from "next-intl";
import { Toaster } from "sonner";

/**
 * The messages at the edge, in the theme the app shows: without a theme of
 * its own, sonner drew every one as a white box, on a dark screen too. Their
 * colours and font are the app's (globals.css, "Messages at the edge").
 */
export function AppToaster() {
  const t = useTranslations("common");
  const { resolvedTheme } = useTheme();
  return (
    // Above the bottom navigation and a floating button, not on them (--toast-bottom, globals.css).
    // Sonner's own 16/24px put the stack over the nav, so a toast took the tap meant for a tab or the bell.
    <Toaster
      theme={resolvedTheme === "light" ? "light" : "dark"}
      position="bottom-right"
      toastOptions={{ closeButtonAriaLabel: t("close") }}
      richColors
      offset={{ bottom: "var(--toast-bottom)" }}
      mobileOffset={{ bottom: "var(--toast-bottom)" }}
    />
  );
}
