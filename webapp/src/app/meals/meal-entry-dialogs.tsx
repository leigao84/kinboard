"use client";

import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Edit, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { MEAL_TYPES, type useRescheduleMealPlanEntry } from "@/hooks";
import type { MealType } from "@/types/database";
import type { MealEntryDialogs } from "./use-meal-entry-dialogs";

/** Move a planned meal to another day or meal. */
export function RescheduleMealDialog({
  dialogs,
  rescheduleEntry,
  mealTypeLabel,
}: {
  dialogs: MealEntryDialogs;
  rescheduleEntry: ReturnType<typeof useRescheduleMealPlanEntry>;
  mealTypeLabel: (type: MealType) => string;
}) {
  const t = useTranslations("meals");
  const tCommon = useTranslations("common");
  const {
    showRescheduleDialog, setShowRescheduleDialog,
    selectedEntry,
    rescheduleDate, setRescheduleDate,
    rescheduleMealType, setRescheduleMealType,
    handleRescheduleConfirm,
  } = dialogs;

  return (
    <>
    {/* Reschedule Dialog */}
    <Dialog open={showRescheduleDialog} onOpenChange={setShowRescheduleDialog}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("rescheduleTitle")}</DialogTitle>
          <DialogDescription>
            {t("rescheduleDescription", { target: selectedEntry?.recipe?.title || selectedEntry?.note || "" })}
          </DialogDescription>
        </DialogHeader>

        <div className="py-4 flex flex-col gap-4">
          <div>
            <label className="text-sm font-medium mb-2 block">
              {t("fieldNewDate")}
            </label>
            <Input
              type="date"
              value={rescheduleDate}
              onChange={(e) => setRescheduleDate(e.target.value)}
            />
          </div>

          <div>
            <label className="text-sm font-medium mb-2 block">
              {t("fieldMealSlot")}
            </label>
            <Select
              value={rescheduleMealType}
              onValueChange={(v) => setRescheduleMealType(v as MealType)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MEAL_TYPES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {mealTypeLabel(value)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => setShowRescheduleDialog(false)}
          >
            {tCommon("cancel")}
          </Button>
          <Button
            onClick={handleRescheduleConfirm}
            disabled={!rescheduleDate || rescheduleEntry.isPending}
          >
            {rescheduleEntry.isPending ? (
              <Loader2 className="size-4 mr-2 animate-spin" />
            ) : null}
            {t("rescheduleConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}

/** Edit a meal that is only a note. */
export function EditMealNoteDialog({ dialogs, weekStart }: { dialogs: MealEntryDialogs; weekStart: string }) {
  const t = useTranslations("meals");
  const tCommon = useTranslations("common");
  const {
    showEditNoteDialog, setShowEditNoteDialog,
    editNoteEntry,
    editNoteInput, setEditNoteInput,
    updateEntry,
  } = dialogs;

  return (
    <>
    {/* Edit Note Dialog */}
    <Dialog open={showEditNoteDialog} onOpenChange={setShowEditNoteDialog}>
      <DialogContent className="sm:max-w-[400px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Edit className="size-5 text-primary" />
            {t("editNoteTitle")}
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <Input
            value={editNoteInput}
            onChange={(e) => setEditNoteInput(e.target.value)}
            placeholder={t("editNotePlaceholder")}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter" && editNoteInput.trim() && editNoteEntry) {
                updateEntry.mutateAsync({
                  weekStart,
                  update: { id: editNoteEntry.id, note: editNoteInput.trim() },
                }).then(() => {
                  setShowEditNoteDialog(false);
                  toast.success(t("noteSaved"));
                }).catch(() => {
                  toast.error(t("noteSaveFailed"));
                });
              }
            }}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setShowEditNoteDialog(false)}>
              {tCommon("cancel")}
            </Button>
            <Button
              disabled={!editNoteInput.trim() || updateEntry.isPending}
              onClick={async () => {
                if (!editNoteEntry) return;
                try {
                  await updateEntry.mutateAsync({
                    weekStart,
                    update: { id: editNoteEntry.id, note: editNoteInput.trim() },
                  });
                  setShowEditNoteDialog(false);
                  toast.success(t("noteSaved"));
                } catch {
                  toast.error(t("noteSaveFailed"));
                }
              }}
            >
              {updateEntry.isPending ? (
                <Loader2 className="size-4 animate-spin mr-2" />
              ) : null}
              {tCommon("save")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
}

/** "Delete this meal?" -- the delete itself offers an undo. */
export function DeleteMealDialog({ dialogs }: { dialogs: MealEntryDialogs }) {
  const t = useTranslations("meals");
  const { entryPendingDelete, setEntryPendingDelete, handleDeleteConfirm } = dialogs;

  return (
    <ConfirmDestructive
      open={!!entryPendingDelete}
      onOpenChange={(open) => !open && setEntryPendingDelete(null)}
      title={t("deleteDialogTitle")}
      description={t("deleteDialogDescription")}
      onConfirm={handleDeleteConfirm}
    />
  );
}
