"use client";

import type { ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Pencil, Trash2, type LucideIcon } from "lucide-react";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { Calendar } from "@/types/database";

/** The words both parts use; every calendar page has them under these keys. */
type Text = (
  key: "emptyTitle" | "emptyDescription" | "addButton" | "editAria" | "deleteAria" | "deleteTitle" | "deleteDescription" | "deleteConfirm",
  values?: { name: string },
) => string;

interface Props {
  t: Text;
  /** Shown while there is no calendar of this kind. */
  icon: LucideIcon;
  calendars: Calendar[];
  onAdd: () => void;
  onEdit: (calendar: Calendar) => void;
  onDelete: (id: string) => void;
  /** Beside the name. */
  badges: (calendar: Calendar) => ReactNode;
  /** Under the name. */
  details: (calendar: Calendar) => ReactNode;
  /** Buttons before edit and delete. */
  actions?: (calendar: Calendar) => ReactNode;
}

/** The calendars of one kind, on the settings pages for ICS, CalDAV and local calendars. */
export function CalendarSourceList({ t, icon: Icon, calendars, onAdd, onEdit, onDelete, badges, details, actions }: Props) {
  if (calendars.length === 0) {
    return (
      <EmptyState
        icon={Icon}
        title={t("emptyTitle")}
        description={t("emptyDescription")}
        action={{ label: t("addButton"), onClick: onAdd }}
      />
    );
  }

  return (
    <Card className="gap-0 divide-y divide-border/50 py-0">
      <AnimatePresence initial={false}>
        {calendars.map((cal) => (
          <motion.div
            key={cal.id}
            data-entry={cal.id}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 p-4 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
          >
            <span className="mt-1 size-4 rounded-full shrink-0" style={{ backgroundColor: cal.color }} aria-hidden="true" />
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="font-medium [overflow-wrap:anywhere]">{cal.name}</p>
                {badges(cal)}
              </div>
              {details(cal)}
            </div>
            <div className="col-span-full flex items-center justify-end gap-1 border-t border-border/50 pt-2 sm:col-span-1 sm:border-0 sm:pt-0">
              {actions?.(cal)}
              <Button
                variant="ghost"
                size="icon"
                className="size-11"
                onClick={() => onEdit(cal)}
                aria-label={t("editAria", { name: cal.name })}
              >
                <Pencil className="size-4" />
              </Button>
              <ConfirmDestructive
                title={t("deleteTitle")}
                description={t("deleteDescription")}
                confirmLabel={t("deleteConfirm")}
                onConfirm={() => onDelete(cal.id)}
              >
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-11 text-destructive hover:text-destructive"
                  aria-label={t("deleteAria", { name: cal.name })}
                >
                  <Trash2 className="size-4" />
                </Button>
              </ConfirmDestructive>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </Card>
  );
}
