"use client";

import { useTranslations } from "next-intl";
import { format } from "date-fns";
import { CalendarIcon, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Calendar } from "@/components/ui/calendar";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { WeekdayPicker } from "@/components/weekday-picker";
import {
  MAX_INTERVAL,
  MONTH_NTHS,
  REPEAT_CHOICES,
  choiceForRule,
  dayFromKey,
  formatRepeatRule,
  monthWeekdayOf,
  parseRepeatRule,
  repeatDays,
  ruleForChoice,
  type MonthWeekday,
  type RepeatChoice,
  type RepeatFreq,
  type RepeatRule,
} from "@/lib/event-repeat";
import { useDateFnsLocale } from "@/hooks/use-intl-locale";

/** What the event dialog holds for a repeat: the choice, its weekdays or its "every N weeks", and an end date if any. */
export interface RepeatValue {
  choice: RepeatChoice;
  days: number[];
  /** "Every N …": the number, NaN while the field is empty, and what it counts. */
  every: number;
  unit: RepeatFreq;
  /** "Monthly on a weekday": which one. */
  monthWeekday: MonthWeekday;
  until: Date | null;
}

const UNITS: RepeatFreq[] = ["daily", "weekly", "monthly", "yearly"];
const NTH_KEY = { 1: "first", 2: "second", 3: "third", 4: "fourth", [-1]: "last" } as const;
/** 2026-10-04 was a Sunday: a date for each weekday, to name it. */
const weekdayDate = (weekday: number) => new Date(2026, 9, 4 + weekday);

export const NO_REPEAT: RepeatValue = { choice: "never", days: [], every: 3, unit: "weekly", monthWeekday: { nth: 1, weekday: 1 }, until: null };

/** The dialog's value for a stored rule, to edit an occurrence's repeat. */
export function repeatValueFromRule(ruleText: string | null | undefined): RepeatValue {
  const rule = parseRepeatRule(ruleText);
  if (!rule) return NO_REPEAT;
  let until: Date | null = null;
  if (rule.until) {
    const [y, m, d] = rule.until.split("-").map(Number);
    until = new Date(y, m - 1, d);
  }
  const choice = choiceForRule(rule);
  return {
    choice,
    days: rule.weekdays ?? [],
    ...(choice === "interval" ? { every: rule.interval, unit: rule.freq } : { every: NO_REPEAT.every, unit: NO_REPEAT.unit }),
    monthWeekday: rule.monthWeekday ?? NO_REPEAT.monthWeekday,
    until,
  };
}

/** The rule a dialog value makes: null for no repeat, custom days with none picked, or an interval without a usable number. */
export function ruleFromRepeatValue(value: RepeatValue): RepeatRule | null {
  return ruleForChoice(value.choice, {
    weekdays: value.days,
    freq: value.unit,
    interval: value.every,
    monthWeekday: value.monthWeekday,
    until: value.until ? format(value.until, "yyyy-MM-dd") : null,
  });
}

/** Whether two dialog values are the same repeat. */
export function sameRepeat(a: RepeatValue, b: RepeatValue): boolean {
  const ra = ruleFromRepeatValue(a);
  const rb = ruleFromRepeatValue(b);
  return (ra ? formatRepeatRule(ra) : "") === (rb ? formatRepeatRule(rb) : "");
}

/**
 * The repeat part of the event dialog: never, daily, weekly, every two weeks,
 * monthly on the date or on a weekday ("first Monday"), yearly, every N days, weeks, months or years, or custom days (the
 * task dialog's weekday toggles), and an optional last day. Only Tiedenwerk's own calendars take repeats; for any
 * other the choice is off and says why.
 */
export function RepeatFields({
  value,
  onChange,
  startDate,
  disabled,
  idPrefix,
  newSeries = true,
}: {
  value: RepeatValue;
  onChange: (value: RepeatValue) => void;
  /** The event's day: custom days start with its weekday, and the end can't be before it. */
  startDate: Date;
  disabled: boolean;
  idPrefix: string;
  /** False while editing an event that already repeats: its day is one of many, not the first. */
  newSeries?: boolean;
}) {
  const t = useTranslations("calendar");
  const dateLocale = useDateFnsLocale();
  const selectId = `${idPrefix}-repeat`;
  const startDay = dayFromKey(format(startDate, "yyyy-MM-dd"))!;
  // "First Monday" or chosen weekdays need not fall on the day picked above:
  // then the first event is on another day, and the form says which.
  const rule = !disabled && newSeries && (value.choice === "monthlyWeekday" || value.choice === "custom") ? ruleFromRepeatValue(value) : null;
  const firstDay = rule ? repeatDays(rule, startDay, startDay, startDay + 62)[0] : undefined;
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={selectId}>{t("fieldRepeat")}</Label>
      <Select
        value={disabled ? "never" : value.choice}
        disabled={disabled}
        onValueChange={(choice) =>
          onChange({
            ...value,
            choice: choice as RepeatChoice,
            days: choice === "custom" && value.days.length === 0 ? [startDate.getDay()] : value.days,
            monthWeekday: choice === "monthlyWeekday" ? monthWeekdayOf(startDay) : value.monthWeekday,
          })
        }
      >
        <SelectTrigger id={selectId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {REPEAT_CHOICES.map((choice) => (
            <SelectItem key={choice} value={choice}>
              {t(`repeat.${choice}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {disabled && <p className="text-xs text-muted-foreground">{t("repeatLocalOnly")}</p>}
      {!disabled && value.choice === "custom" && (
        <WeekdayPicker value={value.days} onChange={(days) => onChange({ ...value, days })} />
      )}
      {!disabled && value.choice === "monthlyWeekday" && (
        <div className="flex gap-2">
          <Select
            value={String(value.monthWeekday.nth)}
            onValueChange={(nth) => onChange({ ...value, monthWeekday: { ...value.monthWeekday, nth: Number(nth) as MonthWeekday["nth"] } })}
          >
            <SelectTrigger id={`${idPrefix}-repeat-nth`} className="h-11 min-w-0 flex-1" aria-label={t("repeatNthLabel")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MONTH_NTHS.map((nth) => (
                <SelectItem key={nth} value={String(nth)}>
                  {t(`repeatNth.${NTH_KEY[nth]}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={String(value.monthWeekday.weekday)}
            onValueChange={(weekday) => onChange({ ...value, monthWeekday: { ...value.monthWeekday, weekday: Number(weekday) } })}
          >
            <SelectTrigger id={`${idPrefix}-repeat-weekday`} className="h-11 min-w-0 flex-1" aria-label={t("repeatWeekdayLabel")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[1, 2, 3, 4, 5, 6, 0].map((weekday) => (
                <SelectItem key={weekday} value={String(weekday)}>
                  {format(weekdayDate(weekday), "EEEE", { locale: dateLocale })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {firstDay !== undefined && firstDay !== startDay && (
        <p className="text-xs text-muted-foreground" data-repeat-first>
          {t("repeatFirstOn", { date: format(new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + firstDay - startDay), "PPPP", { locale: dateLocale }) })}
        </p>
      )}
      {!disabled && value.choice === "interval" && (
        <div className="flex gap-2">
          <Input
            id={`${idPrefix}-repeat-every`}
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_INTERVAL}
            aria-label={t("repeatEvery")}
            className="h-11 w-24"
            value={Number.isNaN(value.every) ? "" : value.every}
            onChange={(e) => onChange({ ...value, every: e.target.valueAsNumber })}
          />
          <Select value={value.unit} onValueChange={(unit) => onChange({ ...value, unit: unit as RepeatFreq })}>
            <SelectTrigger id={`${idPrefix}-repeat-unit`} className="h-11 min-w-0 flex-1" aria-label={t("repeatUnitLabel")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {UNITS.map((unit) => (
                <SelectItem key={unit} value={unit}>
                  {t(`repeatUnit.${unit}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {!disabled && value.choice !== "never" && (
        <div className="flex flex-col gap-2">
          <Label>{t("repeatEnds")}</Label>
          <div className="flex gap-2">
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" className="flex-1 justify-start text-left font-normal" data-testid={`${idPrefix}-repeat-until`}>
                  <CalendarIcon className="mr-2 size-4" />
                  {value.until ? format(value.until, "PPP", { locale: dateLocale }) : t("repeatEndsNever")}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={value.until ?? undefined}
                  onSelect={(until) => until && onChange({ ...value, until })}
                  disabled={(date) => date < new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate())}
                  initialFocus
                />
              </PopoverContent>
            </Popover>
            {value.until && (
              <Button variant="ghost" size="icon" aria-label={t("repeatClearEnd")} onClick={() => onChange({ ...value, until: null })}>
                <X className="size-4" />
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** "Repeats weekly on Mon, Wed, until 31 Dec 2026", for an occurrence's details; null when it doesn't repeat. */
export function useRepeatSummary(): (ruleText: string | null | undefined) => string | null {
  const t = useTranslations("calendar");
  const dateLocale = useDateFnsLocale();
  return (ruleText) => {
    const rule = parseRepeatRule(ruleText);
    if (!rule) return null;
    const choice = choiceForRule(rule);
    const days = (rule.weekdays ?? []).map((d) => format(weekdayDate(d), "EEE", { locale: dateLocale })).join(", ");
    const what =
      choice === "custom"
        ? t("repeatSummary.custom", { days })
        : rule.monthWeekday
          ? t("repeatSummary.monthlyWeekday", {
              nth: t(`repeatOrdinal.${NTH_KEY[rule.monthWeekday.nth]}`),
              day: format(weekdayDate(rule.monthWeekday.weekday), "EEEE", { locale: dateLocale }),
            })
        : choice === "interval"
          ? t(`repeatSummaryEvery.${rule.freq}`, { count: rule.interval })
          : t(`repeatSummary.${choice === "never" || choice === "monthlyWeekday" ? "daily" : choice}`);
    const untilDay = rule.until ? dayFromKey(rule.until) : null;
    if (untilDay === null) return what;
    const [y, m, d] = rule.until!.split("-").map(Number);
    return t("repeatSummaryUntil", { what, date: format(new Date(y, m - 1, d), "PPP", { locale: dateLocale }) });
  };
}
