"use client";

import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formatCents } from "@/lib/pocket-money/format";
import { parseMoneyInput, type MoneyInputResult } from "@/lib/pocket-money/amount-input";

/**
 * A money field: a text field with the decimal keyboard, read by
 * parseMoneyInput, so "5,50", "5.50" and "5" are all understood the same in
 * every engine. Not `type="number"`: Chromium drops a German comma there and
 * reads "5,50" as 550 €, and a mouse wheel over the field changes the money.
 *
 * Under the field it says what will be stored ("= 5,50 €"), or why it
 * can't be: the amount a person sees is the amount that is saved.
 */
export function MoneyInput({
  id,
  value,
  onChange,
  currency,
  allowZero = false,
  onEnter,
  autoFocus,
  describedBy,
  testId,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  currency: string;
  allowZero?: boolean;
  onEnter?: () => void;
  autoFocus?: boolean;
  /** Another line the field is described by (a hint beside it). */
  describedBy?: string;
  testId?: string;
}) {
  const t = useTranslations("pocketMoney");
  const intlLocale = useIntlLocale();
  const parsed = parseMoneyInput(value, { locale: intlLocale, allowZero });
  const note = moneyInputNote(parsed, value, currency, intlLocale, t);
  const noteId = `${id}-note`;
  return (
    <>
      <Input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && parsed.ok) onEnter?.();
        }}
        placeholder={formatCents(500, currency, intlLocale).replace(/[^\d.,]/g, "")}
        aria-invalid={!parsed.ok && parsed.reason !== "empty" ? true : undefined}
        aria-describedby={[note ? noteId : null, describedBy].filter(Boolean).join(" ") || undefined}
        data-testid={testId}
      />
      {note && (
        <p
          id={noteId}
          className={`text-sm ${note.error ? "text-destructive" : "text-muted-foreground"}`}
          data-testid={testId ? `${testId}-note` : undefined}
          aria-live="polite"
        >
          {note.text}
        </p>
      )}
    </>
  );
}

function moneyInputNote(
  parsed: MoneyInputResult,
  value: string,
  currency: string,
  locale: string,
  t: (key: string, values?: Record<string, string>) => string,
): { text: string; error: boolean } | null {
  if (!value.trim()) return null;
  if (parsed.ok) return { text: t("amountPreview", { amount: formatCents(parsed.cents, currency, locale) }), error: false };
  if (parsed.reason === "too_large") return { text: t("amountTooLarge"), error: true };
  if (parsed.reason === "empty") return null;
  return { text: t("amountInvalid"), error: true };
}
