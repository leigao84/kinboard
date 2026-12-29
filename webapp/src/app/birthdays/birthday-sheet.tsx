"use client";

import { TYPE } from "@/components/type-scale";
import Link from "next/link";
import { BellRing, Pencil, Settings2, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BOTTOM_SHEET, SHEET_HEADING, SHEET_ACTIONS } from "@/components/ui/sheet-placement";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { GiftIdeasList } from "@/components/gift-ideas-list";
import { PersonAvatar } from "@/components/person-avatar";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formatDay } from "@/lib/format-day";
import { remindsAhead } from "@/lib/birthday";
import { turnsKey, whenOf, type BirthdayEntry } from "@/lib/birthday-list";

const REMIND_KEY: Record<number, string> = { 1: "remind1Day", 3: "remind3Days", 7: "remind1Week", 14: "remind2Weeks" };

/**
 * One birthday, opened from its row (or from the calendar): when, how old,
 * the reminder, its gift ideas, and Bearbeiten / Löschen. Gift ideas are
 * left off the wall panel.
 *
 * A family member's birthday comes from Settings: its date is changed there
 * and it cannot be deleted here. An entry the family made for the member
 * (typed in, or the row their first gift idea created) is folded into it,
 * and stays in reach: its reminder and photo show and can be changed
 * ("Erinnerung & Foto"), and "Eigenen Eintrag entfernen" deletes that entry
 * alone, with undo. Nothing the family set up turns invisible or
 * unstoppable by being folded.
 */
export function BirthdaySheet({
  entry,
  open,
  onOpenChange,
  onEdit,
  onDelete,
  onCreateGiftRow,
}: {
  entry: BirthdayEntry | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit the entered row: the whole form, or for a member its own entry's reminder and photo. */
  onEdit: (entry: BirthdayEntry) => void;
  /** Delete the entered row; for a member only the entry folded into it. */
  onDelete: (entry: BirthdayEntry) => void;
  /** For a member with no entry: create the row their first gift idea hangs on, returning its id. */
  onCreateGiftRow: (entry: BirthdayEntry) => Promise<string>;
}) {
  const t = useTranslations("birthdays");
  const tCommon = useTranslations("common");
  const intlLocale = useIntlLocale();
  if (!entry) return null;

  const when = whenOf(entry.daysUntil);
  const turns = turnsKey(entry);
  const color = entry.color ?? "hsl(var(--primary))";
  const isMember = entry.source === "member";
  const row = entry.birthday;
  const leapDay = entry.born.getMonth() === 1 && entry.born.getDate() === 29 && entry.next.getMonth() === 2;
  const remind = row ? row.notify_days_before ?? 7 : null;
  const settingsHref = entry.person ? `/settings/people#person-${entry.person.id}` : "/settings/people";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={`sm:max-w-md wall-portrait:max-w-2xl p-0 gap-0 ${BOTTOM_SHEET}`}
        data-testid="birthday-sheet"
        // The sheet, not its first button: on a phone or the wall a focused
        // field throws the keyboard over it.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        <DialogHeader data-entry={row?.id ?? entry.key} className={`${SHEET_HEADING} flex-row items-center gap-3 space-y-0 pb-4`}>
          <PersonAvatar name={entry.name} color={color} avatarUrl={entry.imageUrl} size={64} />
          <div className="min-w-0">
            <DialogTitle className="break-words">{entry.name}</DialogTitle>
            <DialogDescription className="mt-1">
              {turns ? `${t(turns, { age: entry.turns ?? 0 })} · ` : ""}
              <span className={when.key === "whenToday" ? "font-semibold text-primary" : undefined}>{t(when.key, { count: when.count })}</span>
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="flex flex-col gap-5 px-4 pb-5 sm:px-6">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">{t("detailNext")}</dt>
            <dd>{formatDay(entry.next, intlLocale, "longWeekdayDayMonthLong")}</dd>
            <dt className="text-muted-foreground">{t("detailBorn")}</dt>
            <dd>
              {entry.yearKnown ? formatDay(entry.born, intlLocale, "dayMonthLongYear") : `${formatDay(entry.born, intlLocale, "dayMonthLong")} · ${t("yearUnknown")}`}
              {leapDay && <span className="block text-muted-foreground">{t("detailLeapDay")}</span>}
              {/* Without an entry of their own the footer has this link. */}
              {isMember && row && (
                <Link href={settingsHref} className="block min-h-11 py-2 text-primary underline-offset-4 hover:underline" data-testid="birthday-member-settings">
                  {t("changeInSettings")}
                </Link>
              )}
            </dd>
            {remind !== null && (
              <>
                <dt className="text-muted-foreground">{t("fieldReminder")}</dt>
                <dd data-testid="birthday-sheet-remind">
                  {!remindsAhead(remind) ? t("remindNone") : REMIND_KEY[remind] ? t(REMIND_KEY[remind]) : t("remindDays", { count: remind })}
                  {remind > 0 && row?.notify_on_day && <span className="block">{t("remindOnDayToo")}</span>}
                </dd>
              </>
            )}
            {!isMember && entry.person && (
              <>
                <dt className="text-muted-foreground">{t("detailPerson")}</dt>
                <dd className="flex items-center gap-2">
                  <span className="size-2.5 rounded-full" style={{ backgroundColor: entry.person.color }} aria-hidden="true" />
                  {entry.person.name}
                </dd>
              </>
            )}
          </dl>

          {isMember && (
            <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground" data-testid="birthday-member-note">
              {row ? t("memberNoteOwnEntry", { name: entry.name }) : t("memberNote", { name: entry.name })}
            </p>
          )}

          {/* Every birthday has gift ideas; a member's first one creates the row they hang on. */}
          <section className="flex flex-col gap-2 wall-portrait:hidden" aria-labelledby="birthday-gift-heading">
            <h3 id="birthday-gift-heading" className={TYPE.subheading}>{t("giftIdeasHeading")}</h3>
            <GiftIdeasList
              key={entry.key}
              birthdayId={row?.id ?? null}
              ensureBirthday={isMember && !row ? () => onCreateGiftRow(entry) : undefined}
            />
          </section>
        </div>

        <div className={`sticky bottom-0 ${SHEET_ACTIONS}`}>
          {isMember && row ? (
            <>
              <ConfirmDestructive
                title={t("removeOwnTitle")}
                description={t("removeOwnDescription", { name: entry.name })}
                onConfirm={() => onDelete(entry)}
              >
                <Button variant="ghost" data-testid="birthday-sheet-remove-own" className="min-h-11 gap-2 px-3 text-destructive hover:text-destructive">
                  <Trash2 className="size-4" aria-hidden="true" />
                  {t("removeOwn")}
                </Button>
              </ConfirmDestructive>
              <Button className="ml-auto min-h-11 gap-2" onClick={() => onEdit(entry)} data-testid="birthday-sheet-edit-own">
                <BellRing className="size-4" aria-hidden="true" />
                {t("editOwn")}
              </Button>
            </>
          ) : isMember ? (
            <Button asChild className="ml-auto min-h-11 gap-2">
              <Link href={settingsHref}>
                <Settings2 className="size-4" aria-hidden="true" />
                {t("editInSettings")}
              </Link>
            </Button>
          ) : (
            <>
              <ConfirmDestructive
                title={t("deleteTitle")}
                description={t("deleteDescription", { name: entry.name })}
                onConfirm={() => onDelete(entry)}
              >
                <Button variant="ghost" data-testid="birthday-sheet-delete" className="min-h-11 gap-2 px-3 text-destructive hover:text-destructive">
                  <Trash2 className="size-4" aria-hidden="true" />
                  {tCommon("delete")}
                </Button>
              </ConfirmDestructive>
              <Button className="ml-auto min-h-11 gap-2" onClick={() => onEdit(entry)} data-testid="birthday-sheet-edit">
                <Pencil className="size-4" aria-hidden="true" />
                {tCommon("edit")}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
