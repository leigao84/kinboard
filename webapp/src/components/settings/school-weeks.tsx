"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Switch } from "@/components/ui/switch";
import { useUpdatePerson } from "@/hooks";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useToday } from "@/hooks/use-today";
import { formatDay } from "@/lib/format-day";
import { keyToDate } from "@/lib/holiday-entries";
import { addDays, toLocalDateKey } from "@/lib/local-date";
import { dayOfWeekOf } from "@/lib/school-day-rule";
import { anchorFor, mondayOf, schoolWeekOf, type SchoolWeek, type TimetableChild } from "@/lib/timetable-day";

/** The Monday of the school week that counts now: this week's, and at the weekend the coming one. */
export function useSchoolMonday(): string {
  const today = toLocalDateKey(new Date(useToday()));
  const dow = dayOfWeekOf(today);
  return mondayOf(dow === 6 || dow === 0 ? addDays(today, 2) : today);
}

/**
 * A child's A and B weeks: whether there are two timetables that take turns,
 * which one the grid below edits, and which week this one is. Off, which
 * every child is until somebody switches it on, nothing else is shown.
 */
export function SchoolWeeks({
  child,
  editing,
  onEdit,
}: {
  child: TimetableChild & { name: string };
  /** The week the grid shows; null: one timetable. */
  editing: SchoolWeek | null;
  onEdit: (week: SchoolWeek) => void;
}) {
  const t = useTranslations("settings.schedule");
  const intlLocale = useIntlLocale();
  const updatePerson = useUpdatePerson();
  const monday = useSchoolMonday();
  const current = schoolWeekOf(child, monday);

  const save = async (schedule_week_a: string | null) => {
    try {
      await updatePerson.mutateAsync({ id: child.id, schedule_week_a });
    } catch {
      toast.error(t("abSaveFailed"));
    }
  };

  return (
    <div id="ab-weeks" data-setting="ab-weeks" className="mb-4 flex flex-col gap-3 rounded-xl border border-border/60 p-3" data-ab-weeks={current ?? "off"}>
      <div className="flex min-h-11 items-center justify-between gap-4">
        <div className="min-w-0">
          <Label htmlFor="ab-weeks-switch">{t("abLabel")}</Label>
          <p className="text-xs text-muted-foreground">{t("abHint")}</p>
        </div>
        <Switch
          id="ab-weeks-switch"
          checked={current !== null}
          disabled={updatePerson.isPending}
          onCheckedChange={(on) => void save(on ? anchorFor(monday, "A") : null)}
        />
      </div>
      {current && editing && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm">{t("abThisWeek", { date: formatDay(keyToDate(monday), intlLocale, "dayMonth") })}</span>
            <WeekPicker
              label={t("abThisWeek", { date: formatDay(keyToDate(monday), intlLocale, "dayMonth") })}
              value={current}
              disabled={updatePerson.isPending}
              onPick={(week) => void save(anchorFor(monday, week))}
              testId="ab-current"
            />
          </div>
          <p className="text-xs text-muted-foreground">{t("abSwapHint")}</p>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3">
            <span className="text-sm font-medium">{t("abEditing")}</span>
            <WeekPicker label={t("abEditing")} value={editing} onPick={onEdit} testId="ab-editing" />
          </div>
        </>
      )}
    </div>
  );
}

function WeekPicker({
  label, value, disabled, onPick, testId,
}: {
  label: string;
  value: SchoolWeek;
  disabled?: boolean;
  onPick: (week: SchoolWeek) => void;
  testId: string;
}) {
  const t = useTranslations("settings.schedule");
  return (
    <SegmentedControl value={value} onValueChange={(v) => onPick(v as SchoolWeek)} aria-label={label} disabled={disabled} className="h-auto" data-testid={testId}>
      {(["A", "B"] as const).map((week) => (
        <SegmentedControlItem key={week} value={week} className="min-h-11 min-w-20">{t("abWeek", { week })}</SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}
