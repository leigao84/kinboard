"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { CalendarClock, ChevronRight, PiggyBank, Plus, Sparkles, Trash2 } from "lucide-react";
import { SaveButton, useSavedFlash } from "@/components/save-button";
import { useShowSaved } from "@/hooks/use-show-saved";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { PageHeader } from "@/components/page-header";
import {
  useCurrency,
  CURRENCIES,
  useUpdateSetting,
  usePocketMoneyAccounts,
  useCreatePocketMoneyAccount,
  useUpdatePocketMoneyAccount,
  useDeletePocketMoneyAccount,
  useCreatePocketMoneyTransaction,
  useUndoPocketMoneyTransaction,
  useWithdrawalRequests,
  useDecideWithdrawalRequest,
  usePeople,
} from "@/hooks";
import { allowanceSchedule, nextAllowanceDay, daysUntil, formatPayDay } from "@/lib/pocket-money/allowance";
import { formatCents } from "@/lib/pocket-money/format";
import { BalanceForecast } from "@/components/pocket-money/balance-forecast";
import { AmountDialog } from "@/components/pocket-money/amount-dialog";
import { toast } from "sonner";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useFamilyTime } from "@/hooks/use-family-time";
import { formatNumber } from "@/i18n/format-number";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import type { PocketMoneyAccount } from "@/types/database";
import { MoneyInput } from "@/components/pocket-money/money-input";
import { currencySymbol, formatAmountForInput, parseMoneyInput } from "@/lib/pocket-money/amount-input";
import { canStillUndo, UNDO_WINDOW_MS } from "@/lib/pocket-money/money-page";
import { SettingsLoadGate } from "@/components/settings/settings-load-gate";

// Locale-aware short weekday names indexed 0=Sun..6=Sat. Built once
// per locale via Intl.DateTimeFormat off a known Sunday so we don't
// need 7 hand-rolled translation keys per locale.
function useLocalizedDayNames(): readonly string[] {
  const intlLocale = useIntlLocale();
  return useMemo(() => {
    const fmt = new Intl.DateTimeFormat(intlLocale, { weekday: "short" });
    // 2024-01-07 is a Sunday in UTC; offset by 0..6 to walk the week.
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(Date.UTC(2024, 0, 7 + i));
      return fmt.format(d);
    });
  }, [intlLocale]);
}

// Common cadences exposed in the UI. Custom values still go through
// the underlying allowance_interval_days column; this list is the
// "reasonable defaults" UI surface.
const ALLOWANCE_INTERVAL_OPTIONS: ReadonlyArray<{ days: number; labelKey: string }> = [
  { days: 7, labelKey: "intervalWeekly" },
  { days: 14, labelKey: "intervalBiweekly" },
  { days: 28, labelKey: "intervalEveryFourWeeks" },
];

/** Server codes turned into something a parent can act on. */
function decideError(err: unknown, t: (key: string) => string): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes("already_decided")) return t("errorAlreadyDecided");
  if (raw.includes("insufficient_funds")) return t("errorInsufficientFunds");
  if (raw.includes("goal_closed")) return t("errorGoalClosed");
  return t("errorGeneric");
}

export default function PocketMoneySettingsPage() {
  const t = useTranslations("settings.pocketMoney");
  const intlLocale = useIntlLocale();
  const accountsQuery = usePocketMoneyAccounts();
  const { data: accounts = [] } = accountsQuery;
  const peopleQuery = usePeople();
  const { data: people = [] } = peopleQuery;
  const kids = people.filter((p) => p.is_child);
  const create = useCreatePocketMoneyAccount();
  const update = useUpdatePocketMoneyAccount();
  const del = useDeletePocketMoneyAccount();

  const { currency, query: currencyQuery } = useCurrency();
  const updateCurrency = useUpdateSetting<string>();
  const [currencySaving, setCurrencySaving] = useState(false);

  /**
   * Changing the currency **re-labels**; it does not convert. A balance of 500
   * is five of whatever unit the household counts in — the ledger is theirs,
   * and inventing an exchange rate for a child's pocket money would be worse
   * than a wrong symbol. Every account moves together, because one household
   * keeps one set of books.
   */
  async function pickCurrency(next: string) {
    if (next === currency || currencySaving) return;
    setCurrencySaving(true);
    try {
      await updateCurrency.mutateAsync({ key: SETTINGS_KEYS.currency, value: next });
      await Promise.all(
        accounts
          .filter((a) => a.currency !== next)
          .map((a) => update.mutateAsync({ id: a.id, update: { currency: next } })),
      );
    } catch {
      toast.error(t("errorGeneric"));
    } finally {
      setCurrencySaving(false);
    }
  }

  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const deleting = accounts.find((a) => a.id === pendingDelete);

  const liabilityTotal = accounts.reduce((sum, a) => sum + a.balance_cents, 0);

  const accountedPersonIds = new Set(accounts.map((a) => a.person_id));
  const kidsWithoutAccount = kids.filter((k) => !accountedPersonIds.has(k.id));

  const days = useLocalizedDayNames();

  return (
    <main
      id="main-content"
      className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset"
    >
      <div className="relative z-10 max-w-3xl mx-auto space-y-6">
        <PageHeader title={t("title")} icon={PiggyBank} />

        <p className="text-sm text-muted-foreground">{t("intro")}</p>

        {/* All of them together: a new currency is written to every account. */}
        <SettingsLoadGate queries={[currencyQuery, accountsQuery, peopleQuery]}>
          <Card id="currency" data-setting="currency" className="p-4">
            <div className="mb-3">
              <p className="font-medium text-sm">{t("currencyLabel")}</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {t("currencyDescription")}
              </p>
            </div>
            <Select value={currency} onValueChange={pickCurrency} disabled={currencySaving}>
              <SelectTrigger aria-label={t("currencyLabel")} className="min-h-11 w-full sm:w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CURRENCIES.map((code) => (
                  <SelectItem key={code} value={code}>
                    {code}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Card>

          {accounts.length > 0 && (
            <Card className="p-4">
              <p className="text-sm text-muted-foreground">
                {t("liabilityTotal")}:{" "}
                <strong>
                  {formatCents(liabilityTotal, accounts[0].currency, intlLocale)}
                </strong>
              </p>
            </Card>
          )}

          {/* Creatures, task points and rewards moved out of pocket money
              (RFC-017): this page keeps the euros. */}
          <Link
            href="/settings/creatures"
            className="block rounded-xl border border-border p-4 transition hover:bg-white/[0.04]"
            data-testid="creatures-link"
          >
            <span className="flex items-center gap-3">
              <Sparkles className="size-5 shrink-0 text-month-primary" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{t("creaturesLinkTitle")}</span>
                <span className="block text-xs text-muted-foreground">{t("creaturesLinkDescription")}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </span>
          </Link>

          {/* One card per child (page audit 2026-12-11): their requests
              ("Wünsche von Lena"), money in and out with "Wofür?", the
              allowance with a Speichern of its own, interest and the
              forecast. There were two identical "Offene
              Auszahlungsanträge" cards above the children, with no name. */}
          {accounts.map((acct) => (
            <AccountCard
              key={acct.id}
              account={acct}
              name={people.find((p) => p.id === acct.person_id)?.name ?? acct.person_id.slice(0, 8)}
              days={days}
              onDelete={() => setPendingDelete(acct.id)}
            />
          ))}

          {kidsWithoutAccount.map((kid) => (
            <CreateAccountCard
              key={kid.id}
              kid={kid}
              onCreate={() =>
                create
                  .mutateAsync({ person_id: kid.id, currency })
                  .catch(() => toast.error(t("errorGeneric")))
              }
              isPending={create.isPending}
            />
          ))}

          {kids.length === 0 && (
            <Card className="p-6 text-center text-sm text-muted-foreground">
              {t("noKidsHint")}
            </Card>
          )}
        </SettingsLoadGate>

        <ConfirmDestructive
          open={Boolean(pendingDelete)}
          onOpenChange={(o) => !o && setPendingDelete(null)}
          title={t("confirmDeleteTitle")}
          // Names the child and the money that goes with the account.
          description={
            deleting
              ? t("confirmDeleteWithBalance", {
                  name: people.find((p) => p.id === deleting.person_id)?.name ?? "",
                  amount: formatCents(deleting.balance_cents, deleting.currency, intlLocale),
                })
              : t("confirmDeleteDescription")
          }
          cancelLabel={t("cancel")}
          confirmLabel={t("delete")}
          onConfirm={() => {
            if (pendingDelete)
              del
                .mutateAsync(pendingDelete)
                // The dialog closes on click either way, so a failed
                // delete looked exactly like a successful one — the
                // account just quietly reappeared.
                .catch(() => toast.error(t("errorGeneric")));
            setPendingDelete(null);
          }}
        />
      </div>
    </main>
  );
}

/** The allowance as being edited: the amount as typed, the cadence and the day. */
interface AllowanceDraft {
  amount: string;
  /** Days between pay days, or "month". */
  interval: number | "month";
  day: number;
  monthDay: number;
}

function AccountCard({
  account: acct,
  name,
  days,
  onDelete,
}: {
  account: PocketMoneyAccount;
  name: string;
  days: readonly string[];
  onDelete: () => void;
}) {
  const t = useTranslations("settings.pocketMoney");
  const [justSaved, flashSaved] = useSavedFlash();
  const showSaved = useShowSaved();
  const intlLocale = useIntlLocale();
  const update = useUpdatePocketMoneyAccount();
  const txn = useCreatePocketMoneyTransaction();
  const undo = useUndoPocketMoneyTransaction();
  const [booking, setBooking] = useState<"in" | "out" | null>(null);

  // The allowance as stored, and as being edited. Saved with Speichern, on
  // purpose: it saved on every blur, and a cleared field saved 0 € (Max went
  // from 7,50 € to nothing, page audit 2026-12-11).
  const stored: AllowanceDraft = {
    amount: formatAmountForInput(acct.weekly_allowance_cents, intlLocale),
    interval: acct.allowance_month_day ? "month" : acct.allowance_interval_days ?? 7,
    day: acct.allowance_day_of_week,
    monthDay: acct.allowance_month_day ?? 1,
  };
  const storedKey = `${acct.weekly_allowance_cents}|${stored.interval}|${stored.day}|${stored.monthDay}`;
  const [draft, setDraft] = useState<AllowanceDraft>(stored);
  const [draftFor, setDraftFor] = useState(storedKey);
  // Saved elsewhere meanwhile (another screen): start from what is stored now.
  if (draftFor !== storedKey) {
    setDraftFor(storedKey);
    setDraft(stored);
  }
  const parsedAllowance = parseMoneyInput(draft.amount, { allowZero: true, locale: intlLocale });
  const dirty =
    !parsedAllowance.ok ||
    parsedAllowance.cents !== acct.weekly_allowance_cents ||
    draft.interval !== stored.interval ||
    (draft.interval === "month" ? draft.monthDay !== stored.monthDay : draft.day !== stored.day);

  const saveAllowance = () => {
    if (!parsedAllowance.ok) return;
    update
      .mutateAsync({
        id: acct.id,
        update: {
          weekly_allowance_cents: parsedAllowance.cents,
          ...(draft.interval === "month"
            ? { allowance_month_day: draft.monthDay }
            : { allowance_month_day: null, allowance_interval_days: draft.interval, allowance_day_of_week: draft.day }),
        },
      })
      .then(flashSaved)
      .catch(() => toast.error(t("errorGeneric")));
  };

  // A parent's booking, with what it was for, and a 10 s undo in its toast.
  const book = async (cents: number, note: string | undefined, direction: "in" | "out") => {
    const result = (await txn.mutateAsync({
      accountId: acct.id,
      amount_cents: direction === "in" ? cents : -cents,
      type: direction === "in" ? "manual_deposit" : "withdrawal",
      note: note || null,
    })) as { transaction?: { id?: string; created_at?: string } } | null;
    // null: the server wanted the PIN again, and PinGuard is asking for it.
    if (!result) return;
    const tx = result.transaction;
    // The new balance lights up; the message stays for its Undo.
    showSaved(`balance-${acct.id}`, null);
    const amount = `${direction === "in" ? "+" : "−"}${formatCents(cents, acct.currency, intlLocale)}`;
    if (!tx?.id) {
      return;
    }
    const id = tx.id;
    // The window starts when the answer arrived on this device, by this
    // device's clock: a wall tablet whose clock runs 15 s ahead would
    // otherwise be "too late" on every tap. The server keeps its own window
    // (created_at), and it is the one that counts.
    const receivedAt = new Date().toISOString();
    toast.success(t("booked", { name, amount }), {
      duration: UNDO_WINDOW_MS,
      action: {
        label: t("undo"),
        onClick: () => {
          if (!canStillUndo(receivedAt, new Date())) {
            toast.error(t("undoTooLate"));
            return;
          }
          undo
            .mutateAsync({ id, accountId: acct.id })
            .then(() => toast.success(t("undone")))
            .catch((err: unknown) => {
              const code = err instanceof Error ? err.message : "";
              toast.error(
                code === "too_late"
                  ? t("undoTooLate")
                  // The deposit was spent meanwhile (an approved request): say so.
                  : code === "insufficient_funds"
                    ? t("undoSpent")
                    : t("undoFailed"),
              );
            });
        },
      },
    });
  };

  const { zone, todayKey } = useFamilyTime();
  const today = todayKey();
  const next =
    acct.weekly_allowance_cents > 0
      ? nextAllowanceDay(allowanceSchedule(acct), today)
      : null;
  const symbol = currencySymbol(acct.currency, intlLocale);
  const amountId = `allowance-${acct.id}`;

  return (
    <Card className="space-y-4 p-4" data-testid="pocket-money-account" data-person={acct.person_id}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-medium [overflow-wrap:anywhere]">{name}</h2>
          <p data-entry={`balance-${acct.id}`} className="my-1 rounded-lg text-2xl font-medium tabular-nums text-primary [overflow-wrap:anywhere]">
            {formatCents(acct.balance_cents, acct.currency, intlLocale)}
          </p>
          <p className="text-sm text-muted-foreground">
            {t("aprSummaryLabel", { pct: formatNumber(acct.apr_bps / 100, intlLocale, 1) })} ·{" "}
            {acct.allowance_month_day
              ? t("allowancePerMonth", { amount: formatCents(acct.weekly_allowance_cents, acct.currency, intlLocale) })
              : t("allowancePerInterval", {
                  amount: formatCents(acct.weekly_allowance_cents, acct.currency, intlLocale),
                  days: acct.allowance_interval_days ?? 7,
                })}
          </p>
          {/* The schedule is only trustworthy if you can see when it next
              fires: a fortnightly allowance working perfectly looks like a
              broken cron for up to 13 days otherwise. */}
          {next && (
            <p className="mt-2 flex items-start gap-1.5 text-sm text-muted-foreground">
              <CalendarClock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {/* One run of text, so a narrow card wraps it as a sentence rather than in two columns. */}
              <span className="min-w-0">
                {t("nextAllowanceSummary", {
                  date: formatPayDay(next, intlLocale),
                  days: daysUntil(next, today),
                })}
                {acct.last_allowance_at && (
                  <span className="opacity-70">
                    {" · "}
                    {t("lastAllowanceSummary", {
                      date: new Date(acct.last_allowance_at).toLocaleDateString(intlLocale, { day: "numeric", month: "short", timeZone: zone }),
                    })}
                  </span>
                )}
              </span>
            </p>
          )}
        </div>
        <Button
          aria-label={t("deleteAccountAria", { name })}
          variant="ghost"
          size="icon"
          className="size-11 shrink-0"
          onClick={onDelete}
        >
          <Trash2 className="size-4 text-destructive" />
        </Button>
      </div>

      <AccountRequests accountId={acct.id} currency={acct.currency} name={name} />

      {/* Money in and out now, with what for: the history then reads
          "Geburtstag Oma", not "Einzahlung". */}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="min-h-11 flex-1 sm:flex-none" onClick={() => setBooking("in")} data-testid="give-money">
          {t("giveMoney")}
        </Button>
        <Button variant="outline" className="min-h-11 flex-1 sm:flex-none" onClick={() => setBooking("out")} data-testid="pay-out">
          {t("payOut")}
        </Button>
      </div>

      <div className="space-y-3 border-t border-border pt-3">
        <p className="text-[0.8125rem] font-medium uppercase tracking-wide text-muted-foreground">{t("groupAllowance")}</p>
        <p className="text-sm text-muted-foreground">{t("groupAllowanceHint")}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor={amountId}>{t("allowanceLabel", { currency: symbol })}</Label>
            <MoneyInput
              id={amountId}
              value={draft.amount}
              onChange={(amount) => setDraft((d) => ({ ...d, amount }))}
              currency={acct.currency}
              allowZero
              onEnter={saveAllowance}
              testId="allowance-amount"
            />
            {!draft.amount.trim() && (
              <p className="text-sm text-destructive" role="alert">
                {t("allowanceEmpty")}
              </p>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${amountId}-interval`}>{t("allowanceIntervalLabel")}</Label>
            <Select value={String(draft.interval)} onValueChange={(v) => setDraft((d) => ({ ...d, interval: v === "month" ? "month" : Number(v) }))}>
              <SelectTrigger id={`${amountId}-interval`} className="min-h-11 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ALLOWANCE_INTERVAL_OPTIONS.map((opt) => (
                  <SelectItem key={opt.days} value={String(opt.days)}>
                    {t(opt.labelKey)}
                  </SelectItem>
                ))}
                <SelectItem value="month">{t("intervalMonthly")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${amountId}-day`}>{t("allowanceDayLabel")}</Label>
            <Select
              value={String(draft.interval === "month" ? draft.monthDay : draft.day)}
              onValueChange={(v) => setDraft((d) => (d.interval === "month" ? { ...d, monthDay: Number(v) } : { ...d, day: Number(v) }))}
            >
              <SelectTrigger id={`${amountId}-day`} className="min-h-11 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {draft.interval === "month"
                  ? Array.from({ length: 31 }, (_, i) => (
                      <SelectItem key={i + 1} value={String(i + 1)}>
                        {t("monthDayOption", { day: i + 1 })}
                      </SelectItem>
                    ))
                  : days.map((d, i) => (
                      <SelectItem key={i} value={String(i)}>
                        {d}
                      </SelectItem>
                    ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        {draft.interval === "month" && draft.monthDay > 28 && (
          <p className="text-sm text-muted-foreground">{t("monthDayShortHint")}</p>
        )}
        <SaveButton
          className="min-h-11"
          disabled={!dirty || !parsedAllowance.ok}
          saving={update.isPending}
          saved={justSaved}
          onClick={saveAllowance}
          data-testid="allowance-save"
        >
          {t("save")}
        </SaveButton>
      </div>

      {/* Interest is set once and forgotten, so it sits below the allowance. */}
      <div className="space-y-2 border-t border-border pt-3">
        <p className="text-[0.8125rem] font-medium uppercase tracking-wide text-muted-foreground">{t("groupInterest")}</p>
        <div className="space-y-1 sm:max-w-sm">
          <Label>
            {t("aprLabel")} ({formatNumber(acct.apr_bps / 100, intlLocale, 1)}%)
          </Label>
          <Slider
            aria-label={t("aprLabel")}
            // Uncontrolled with `key` so the slider has internal drag state:
            // fully controlled against server state freezes the thumb mid-drag.
            key={`apr-${acct.id}-${acct.apr_bps}`}
            defaultValue={[acct.apr_bps / 100]}
            min={0}
            max={50}
            step={1}
            onValueCommit={([v]) =>
              update
                .mutateAsync({ id: acct.id, update: { apr_bps: Math.round(v * 100) } })
                // Uncontrolled: a rejected save would leave the new value showing as if it had stuck.
                .catch(() => toast.error(t("errorGeneric")))
            }
          />
          {acct.apr_bps > 2000 && <p className="text-sm text-warning-strong">{t("aprHighWarning")}</p>}
        </div>
      </div>

      <BalanceForecast account={acct} />

      <AmountDialog
        open={booking !== null}
        onOpenChange={(o) => !o && setBooking(null)}
        title={booking === "out" ? t("payOut") : t("giveMoney")}
        description={booking === "out" ? t("payOutDescription", { name }) : t("giveMoneyDescription", { name })}
        confirmLabel={booking === "out" ? t("payOut") : t("giveMoney")}
        withReason
        reasonLabel={t("bookingNoteLabel")}
        reasonPlaceholder={t("bookingNotePlaceholder")}
        currency={acct.currency}
        onConfirm={async (cents, note) => {
          if (booking) await book(cents, note, booking);
        }}
        isSubmitting={txn.isPending}
      />
    </Card>
  );
}

/** "Wünsche von Lena": this child's waiting requests, answered here with the Settings unlock. */
function AccountRequests({ accountId, currency, name }: { accountId: string; currency: string; name: string }) {
  const t = useTranslations("settings.pocketMoney");
  const intlLocale = useIntlLocale();
  const { data: requests = [] } = useWithdrawalRequests(accountId, "pending");
  const decide = useDecideWithdrawalRequest();

  if (requests.length === 0) return null;

  return (
    <div className="space-y-2 rounded-xl border border-amber-400/40 bg-amber-400/10 p-3" data-testid="account-requests">
      <h3 className="text-sm font-medium">{t("requestsFor", { name })}</h3>
      {requests.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center justify-between gap-2">
          {/* At least 12rem before the buttons share the line: on a phone they wrap below instead of over the reason. */}
          <p className="min-w-0 flex-[1_1_12rem] break-words text-base">
            <span className="font-semibold tabular-nums">{formatCents(r.amount_cents, currency, intlLocale)}</span>
            {" · "}
            {r.reason || t("noReason")}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              className="min-h-11"
              // One decision at a time per request: a double tap must not
              // send a second while the first is still on its way.
              disabled={decide.isPending && decide.variables?.id === r.id}
              onClick={() =>
                decide
                  .mutateAsync({ id: r.id, status: "denied" })
                  .catch((err) => toast.error(decideError(err, t)))
              }
            >
              {t("deny")}
            </Button>
            <Button
              className="min-h-11"
              disabled={decide.isPending && decide.variables?.id === r.id}
              onClick={() =>
                decide
                  .mutateAsync({ id: r.id, status: "approved" })
                  // 409 already_decided (another device got there first) and
                  // an auto-deny for want of money both say so.
                  .catch((err) => toast.error(decideError(err, t)))
              }
            >
              {t("approve")}
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}

interface CreateAccountKid { id: string; name: string }

function CreateAccountCard({
  kid,
  onCreate,
  isPending,
}: {
  kid: CreateAccountKid;
  onCreate: () => void;
  isPending: boolean;
}) {
  const t = useTranslations("settings.pocketMoney");

  // The euros only. A creature is switched on separately, under Settings ->
  // Creatures & rewards (RFC-017).
  return (
    <Card className="p-4 space-y-3">
      <p className="text-sm font-medium">
        {t("createAccountForKid", { name: kid.name })}
      </p>
      <Button className="min-h-11 w-full whitespace-normal" disabled={isPending} onClick={onCreate}>
        <Plus className="size-4 mr-1" />
        {t("create")}
      </Button>
    </Card>
  );
}
