"use client";

import { useTranslations } from "next-intl";
import { EllipsisVertical, Pencil, RefreshCw, Smartphone, Trash2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const MENU_BUTTON =
  "flex size-12 shrink-0 items-center justify-center rounded-full hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const ITEM = "min-h-12 gap-3 rounded-xl px-3 text-base [&>svg]:size-5 [&>svg]:text-muted-foreground";

export interface StoreMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ticked: number;
  screenStaysOn: boolean;
  onEdit: () => void;
  onSync: () => void;
  onClear: () => void;
}

/** What is needed less often, behind the three dots. */
export function StoreMenu({ open, onOpenChange, ticked, screenStaysOn, onEdit, onSync, onClear }: StoreMenuProps) {
  const t = useTranslations("einkaufen");
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger className={MENU_BUTTON} aria-label={t("more")} data-testid="einkaufen-more">
        <EllipsisVertical className="size-5" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" collisionPadding={16} className="w-[17.5rem] max-w-[calc(100vw-2rem)] rounded-2xl p-1.5 elev-lg">
        <DropdownMenuItem className={ITEM} onSelect={onEdit}>
          <Pencil strokeWidth={1.75} aria-hidden="true" />
          {t("editTitle")}
        </DropdownMenuItem>
        <DropdownMenuItem className={ITEM} onSelect={onSync}>
          <RefreshCw strokeWidth={1.75} aria-hidden="true" />
          {t("syncNow")}
        </DropdownMenuItem>
        <DropdownMenuItem className={ITEM} onSelect={onClear} disabled={ticked === 0}>
          <Trash2 strokeWidth={1.75} aria-hidden="true" />
          {t("deleteTicked")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="flex min-h-12 items-center gap-3 px-3 text-sm font-normal text-muted-foreground">
          <Smartphone className="size-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          {t(screenStaysOn ? "screenStaysOn" : "screenMayGoOff")}
        </DropdownMenuLabel>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
