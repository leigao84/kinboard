"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSetting, useUpdateSetting } from "@/hooks/use-queries";
import { DEFAULT_TASK_POINTS_LIMIT, isTaskPointsLimit, MAX_TASK_POINTS_LIMIT, readTaskPointsLimit } from "@/lib/task-points-limit";
import { SETTINGS_KEYS } from "@/lib/settings-keys";

/**
 * Settings → Creatures & rewards → Points per task: from how many points on a
 * task needs the settings PIN. Saved on leaving the field, like the numbers
 * around it; emptied, it is the standard again.
 */
export function TaskPointsLimitSettings() {
  const t = useTranslations("settings.creatures");
  const { data, isSuccess } = useSetting<unknown>(SETTINGS_KEYS.taskPointsLimit, null);
  const save = useUpdateSetting<number>();
  const limit = readTaskPointsLimit(data);

  const commit = async (field: HTMLInputElement) => {
    const raw = field.value.trim();
    const next = raw === "" ? DEFAULT_TASK_POINTS_LIMIT : Number(raw);
    if (!isTaskPointsLimit(next)) {
      field.value = String(limit);
      toast.error(t("taskLimitInvalid", { max: MAX_TASK_POINTS_LIMIT }));
      return;
    }
    field.value = String(next);
    if (next === limit) return;
    try {
      await save.mutateAsync({ key: SETTINGS_KEYS.taskPointsLimit, value: next });
    } catch (err) {
      field.value = String(limit);
      toast.error(err instanceof Error && err.message === "pin_required" ? t("errorPinRequired") : t("errorGeneric"));
    }
  };

  return (
    <Card id="task-points" data-setting="task-points" className="scroll-mt-24 space-y-3 p-4">
      <div className="space-y-1">
        <Label htmlFor="task-points-limit" className="text-base">{t("taskLimitLabel")}</Label>
        <p className="text-sm text-muted-foreground">{t("taskLimitHint")}</p>
      </div>
      <div className="flex items-center gap-3">
        <Input
          // A new key when the stored limit changes, so the field shows it.
          key={limit}
          id="task-points-limit"
          className="h-11 w-28 text-right tabular-nums"
          type="number"
          inputMode="numeric"
          min={0}
          max={MAX_TASK_POINTS_LIMIT}
          step={1}
          defaultValue={limit}
          disabled={!isSuccess || save.isPending}
          onBlur={(e) => void commit(e.target)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        <span className="text-sm text-muted-foreground">{t("taskLimitUnit")}</span>
      </div>
    </Card>
  );
}
