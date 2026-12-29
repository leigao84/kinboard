"use client";

import { useId, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { format } from "date-fns";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BirthdayPhotoField } from "@/components/birthday-photo-field";
import { BOTTOM_SHEET, SHEET_HEADING, SHEET_ACTIONS } from "@/components/ui/sheet-placement";
import { useDateFnsLocale } from "@/hooks/use-intl-locale";
import { useCreateBirthday, useUpdateBirthday } from "@/hooks";
import { NO_REMINDER, UNKNOWN_BIRTH_YEAR, parseBirthdayDate } from "@/lib/birthday";
import { checkBirthdayForm, MIN_FORM_YEAR, type BirthdayFormError } from "@/lib/birthday-list";
import type { Birthday, Person } from "@/types/database";

const NOBODY = "none";
const NONE = String(NO_REMINDER);
const REMIND = ["0", "1", "3", "7", "14", NONE] as const;
const REMIND_KEY: Record<(typeof REMIND)[number], string> = {
  "0": "remindDays", "1": "remind1Day", "3": "remind3Days", "7": "remind1Week", "14": "remind2Weeks", [NONE]: "remindNone",
};

/**
 * Adding and editing a birthday: one form, as a bottom sheet on a phone, a
 * panel at the side on a landscape screen. It used to be two dialogs copied
 * from each other that had drifted apart (labels, placeholders, gift ideas in
 * one only). The page mounts it fresh for every opening (`key`), so it never
 * starts with the last birthday's values -- closing an edit with Esc and then
 * tapping "Neuer Geburtstag" opened a form already filled with it, and saving
 * that made a duplicate.
 *
 * Gift ideas are not here: they live in the birthday's sheet and save at
 * once, while this form saves on Speichern.
 *
 * With `member`, the row edited is an entry folded into that family member
 * (lib/birthday-list.ts): its name and date are the member's, kept in
 * Settings, so the form offers only what is the entry's own -- the reminder
 * and the photo.
 */
export function BirthdayFormSheet({
  open,
  onOpenChange,
  editing,
  people,
  familyDay,
  member = null,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The birthday being edited; null adds one. */
  editing: Birthday | null;
  people: Person[] | undefined;
  /** The family's today: the latest year a birth can be in. */
  familyDay: Date;
  /** The family member `editing` is folded into: only reminder and photo. */
  member?: Person | null;
  onSaved: (birthday: Birthday) => void;
}) {
  const t = useTranslations("birthdays");
  const tCommon = useTranslations("common");
  const dateLocale = useDateFnsLocale();
  const id = useId();
  const ids = {
    name: `${id}-name`, day: `${id}-day`, month: `${id}-month`, year: `${id}-year`,
    unknown: `${id}-unknown`, person: `${id}-person`, remind: `${id}-remind`, onDay: `${id}-on-day`,
  };
  const months = useMemo(
    () => Array.from({ length: 12 }, (_, i) => format(new Date(2000, i, 1), "MMMM", { locale: dateLocale })),
    [dateLocale],
  );

  const [initial] = useState(() => {
    if (!editing) return { name: "", day: "", month: "", year: "", yearUnknown: false, person: NOBODY, remind: "7", onDay: false, image: null as string | null };
    const born = parseBirthdayDate(editing.date);
    // A birthday without a year shows an empty year field, not 2400. A birth
    // this year keeps its year: hasBirthYear won't vouch for an age from it,
    // but saving the form must not turn it into "Jahr unbekannt".
    const yearKnown = editing.year_known !== false && born.getFullYear() !== UNKNOWN_BIRTH_YEAR;
    return {
      name: editing.name,
      day: String(born.getDate()),
      month: String(born.getMonth() + 1),
      year: yearKnown ? String(born.getFullYear()) : "",
      yearUnknown: !yearKnown,
      person: editing.person_id ?? NOBODY,
      remind: String(editing.notify_days_before ?? 7),
      onDay: editing.notify_on_day,
      image: editing.image_url ?? null,
    };
  });
  const [name, setName] = useState(initial.name);
  const [day, setDay] = useState(initial.day);
  const [month, setMonth] = useState(initial.month);
  const [year, setYear] = useState(initial.year);
  const [yearUnknown, setYearUnknown] = useState(initial.yearUnknown);
  const [person, setPerson] = useState(initial.person);
  const [remind, setRemind] = useState(initial.remind);
  const [onDay, setOnDay] = useState(initial.onDay);
  const [image, setImage] = useState<string | null>(initial.image);
  // Errors show once Speichern was tried, then follow the typing.
  const [tried, setTried] = useState(false);

  const create = useCreateBirthday();
  const update = useUpdateBirthday();
  const pending = create.isPending || update.isPending;

  const check = checkBirthdayForm({ name, day, month, year, yearUnknown }, familyDay.getFullYear());
  const shown = tried ? check.errors : {};
  const message = (error: BirthdayFormError | undefined) => {
    switch (error) {
      case undefined: return null;
      case "dayInvalid":
        return check.maxDays ? t("validationInvalidDate", { month: months[Number(month) - 1], maxDays: check.maxDays }) : t("errorDayRange");
      case "yearTooEarly": return t("errorYearTooEarly", { year: MIN_FORM_YEAR });
      case "yearFuture": return t("errorYearFuture", { year: familyDay.getFullYear() });
      default: return t(`error.${error}`);
    }
  };
  const fieldError = (field: "name" | "day" | "month" | "year") => {
    const text = message(shown[field]);
    return text ? <p id={`${ids[field]}-error`} className="text-sm text-destructive" role="alert">{text}</p> : null;
  };
  const invalid = (field: "name" | "day" | "month" | "year") =>
    shown[field] ? { "aria-invalid": true as const, "aria-describedby": `${ids[field]}-error` } : {};

  // "On the day" as well only means something beside a reminder ahead.
  const remindsBefore = Number(remind) > 0;
  const reminder = { notify_days_before: Number(remind), notify_on_day: remindsBefore && onDay };

  const save = async () => {
    if (member && editing) {
      try {
        onSaved((await update.mutateAsync({ id: editing.id, ...reminder, image_url: image })) as Birthday);
      } catch {
        toast.error(t("saveFailed"));
      }
      return;
    }
    setTried(true);
    if (!check.date) return;
    const fields = {
      name: name.trim(),
      date: check.date,
      person_id: person === NOBODY ? null : person,
      ...reminder,
      image_url: image,
    };
    try {
      const saved = editing
        ? await update.mutateAsync({ id: editing.id, ...fields })
        : await create.mutateAsync(fields);
      onSaved(saved as Birthday);
    } catch {
      toast.error(t("saveFailed"));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={`sm:max-w-lg p-0 gap-0 ${BOTTOM_SHEET}`}
        data-testid="birthday-form"
        // Editing, the sheet itself takes focus, not the name: on a phone or
        // the wall a focused field throws the keyboard over the form (as the
        // task sheet does). A new birthday focuses its name (autoFocus).
        onOpenAutoFocus={(event) => {
          if (!editing) return;
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        <DialogHeader className={SHEET_HEADING}>
          <DialogTitle>{member ? t("ownEntryTitle", { name: member.name }) : editing ? t("editDialogTitle") : t("addDialogTitle")}</DialogTitle>
          {member && <p className="text-sm text-muted-foreground">{t("ownEntryHint", { name: member.name })}</p>}
        </DialogHeader>

        <form
          className="flex flex-col gap-4 px-4 pb-4 pt-2 sm:px-6"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {!member && (
          <>
          <div className="flex flex-col gap-2">
            <Label htmlFor={ids.name}>{t("fieldName")}</Label>
            <Input id={ids.name} value={name} placeholder={t("namePlaceholder")} onChange={(e) => setName(e.target.value)} autoFocus={!editing} {...invalid("name")} />
            {fieldError("name")}
          </div>

          <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-end gap-3 min-[410px]:grid-cols-[5rem_minmax(0,1fr)_6rem]">
            <div className="flex flex-col gap-2">
              <Label htmlFor={ids.day}>{t("fieldDay")}</Label>
              <Input id={ids.day} type="number" inputMode="numeric" min={1} max={31} placeholder="15" value={day} onChange={(e) => setDay(e.target.value)} {...invalid("day")} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={ids.month}>{t("fieldMonth")}</Label>
              <Select value={month} onValueChange={setMonth}>
                <SelectTrigger id={ids.month} {...invalid("month")}>
                  <SelectValue placeholder={t("monthPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  {months.map((label, i) => (
                    <SelectItem key={label} value={String(i + 1)}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2 col-span-2 min-[410px]:col-span-1">
              <Label htmlFor={ids.year}>{t("fieldYearOptional")}</Label>
              <Input
                id={ids.year}
                type="text"
                inputMode="numeric"
                maxLength={4}
                placeholder="1985"
                value={year}
                disabled={yearUnknown}
                onChange={(e) => {
                  setYear(e.target.value);
                  if (e.target.value) setYearUnknown(false);
                }}
                {...invalid("year")}
              />
            </div>
          </div>
          {(shown.day || shown.month || shown.year) && (
            <div className="-mt-2 flex flex-col gap-1">
              {fieldError("day")}
              {fieldError("month")}
              {fieldError("year")}
            </div>
          )}
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox
              id={ids.unknown}
              data-testid="birthday-year-unknown"
              checked={yearUnknown}
              onCheckedChange={(checked) => {
                setYearUnknown(checked === true);
                if (checked === true) setYear("");
              }}
            />
            <Label htmlFor={ids.unknown} className="cursor-pointer text-sm font-normal text-muted-foreground">
              {t("yearUnknown")}
            </Label>
          </div>

          </>
          )}

          <div className={member ? "flex flex-col gap-4" : "grid grid-cols-1 gap-4 sm:grid-cols-2"}>
            {!member && (
            <div className="flex flex-col gap-2">
              <Label htmlFor={ids.person}>{t("fieldPersonOptional")}</Label>
              <Select value={person} onValueChange={setPerson}>
                <SelectTrigger id={ids.person}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NOBODY}>
                    <span className="text-muted-foreground">{t("personUnassigned")}</span>
                  </SelectItem>
                  {(people ?? []).map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      <div className="flex items-center gap-2">
                        <div className="size-3 rounded-full" style={{ backgroundColor: p.color }} />
                        {p.name}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor={ids.remind}>{t("fieldReminder")}</Label>
              <Select value={remind} onValueChange={setRemind}>
                <SelectTrigger id={ids.remind} data-testid="birthday-remind">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {/* A value set elsewhere (the Integration API takes 0..60) stays selectable. */}
                  {(REMIND as readonly string[]).includes(remind) ? null : (
                    <SelectItem value={remind}>{t("remindDays", { count: Number(remind) })}</SelectItem>
                  )}
                  {REMIND.map((d) => (
                    <SelectItem key={d} value={d}>{t(REMIND_KEY[d], { count: Number(d) })}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {remindsBefore && (
                <div className="flex min-h-11 items-center gap-2">
                  <Checkbox id={ids.onDay} data-testid="birthday-remind-on-day" checked={onDay} onCheckedChange={(checked) => setOnDay(checked === true)} />
                  <Label htmlFor={ids.onDay} className="cursor-pointer text-sm font-normal text-muted-foreground">
                    {t("remindOnDayToo")}
                  </Label>
                </div>
              )}
            </div>
          </div>

          <BirthdayPhotoField
            value={image}
            onChange={setImage}
            label={t("fieldPhotoOptional")}
            chooseLabel={image ? t("changePhoto") : t("choosePhoto")}
            removeLabel={t("removePhoto")}
          />
          {/* Enter in a field submits. */}
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </form>

        <div className={`sticky bottom-0 ${SHEET_ACTIONS}`}>
          <Button variant="outline" className="min-h-11" onClick={() => onOpenChange(false)}>
            {tCommon("cancel")}
          </Button>
          <Button className="min-h-11" onClick={() => void save()} disabled={pending} data-testid="birthday-save">
            {pending ? (
              <>
                <Loader2 className="mr-2 size-4 animate-spin" />
                {t("saving")}
              </>
            ) : (
              tCommon("save")
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
