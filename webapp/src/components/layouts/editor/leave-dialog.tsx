"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLeaveGuard } from "@/hooks/use-leave-guard";

/** Asks what to do with unsaved changes when the editor is left inside the app. A save that fails stays here, with its reason. */
export function LeaveDialog({ dirty, onSave, onDiscard }: { dirty: boolean; onSave: () => Promise<boolean>; onDiscard: () => void }) {
  const t = useTranslations("settings.layouts.editor.leave");
  const { asking, stay, leave } = useLeaveGuard(dirty);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      if (await onSave()) leave();
      else stay();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={asking} onOpenChange={(open) => !open && !saving && stay()}>
      <DialogContent className="sm:max-w-md" data-testid="leave-dialog">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={stay} disabled={saving} data-testid="leave-stay">
            {t("stay")}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              onDiscard();
              leave();
            }}
            disabled={saving}
            data-testid="leave-discard"
          >
            {t("discard")}
          </Button>
          <Button onClick={() => void save()} disabled={saving} className="gap-2" data-testid="leave-save">
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
