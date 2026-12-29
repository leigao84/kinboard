"use client";

import { Printer } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useBrowserValue } from "@/hooks/use-browser-value";
import { isDesktopWallScreen } from "@/lib/desktop-bridge";

/** Not on a wall screen of the desktop app: it doesn't print, the print window leads to the desktop. */
export function RecipePrintButton() {
  const t = useTranslations("recipes");
  const wall = useBrowserValue(isDesktopWallScreen, false);
  if (wall) return null;
  return (
    <Button variant="ghost" size="icon" className="size-11" onClick={() => window.print()} aria-label={t("detail.printAria")}>
      <Printer className="size-5" />
    </Button>
  );
}
