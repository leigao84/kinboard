/**
 * What a person typed into a money field, as whole cents, read from the text
 * and never by multiplying a float.
 *
 * The fields are text fields with the decimal keyboard, not
 * `<input type="number">`: Chromium, the engine of most wall screens, drops a
 * German comma from such a field, so "5,50" arrives as "550" and would be
 * stored as 550,00 €. WebKit keeps it, so a check in Safari shows nothing.
 *
 * Read the way people write money:
 *   - "5,50", "5.50", "5", "7,5", "7," and "0,10";
 *   - with thousands: "1.299,00", "1,299.00", "1'299.50", "1 299,50";
 *   - a currency sign before or after ("5,50 €", "€5.50").
 * Both separators present: the last one is the decimal one. One separator
 * with one or two digits after it is a decimal on every screen ("5.50" on a
 * German one is 5,50 €). One separator with three digits after it is the
 * thousands separator if it is the screen's own ("1.299" is 1.299 € on a
 * German screen), and otherwise refused: no money has three decimals, and
 * "5,555" could be either. Anything else -- a minus, letters, exponents, a
 * group that is not three digits -- is refused rather than guessed at.
 */

/** The most one booking, request, goal or allowance may be: 999.999,99. */
export const MAX_AMOUNT_CENTS = 99_999_999;

export type MoneyInputResult =
  | { ok: true; cents: number }
  | { ok: false; reason: "empty" | "invalid" | "zero" | "too_large" };

/** The screen's decimal separator, "," or "."; the German comma when no screen locale is given. */
export function decimalSeparator(locale?: string): "," | "." {
  if (!locale) return ",";
  try {
    const part = new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === "decimal");
    return part?.value === "." ? "." : ",";
  } catch {
    return ",";
  }
}

const GROUPED = (sep: string) => new RegExp(`^\\d{1,3}(?:\\${sep}\\d{3})+$`);

/** The integer part, with its thousands separators (if any) checked and removed; null when malformed. */
function integerDigits(part: string, groupSeps: string[]): string | null {
  if (/^\d+$/.test(part)) return part;
  for (const sep of groupSeps) {
    if (GROUPED(sep).test(part)) return part.split(sep).join("");
  }
  return null;
}

export function parseMoneyInput(
  text: string,
  options: { locale?: string; allowZero?: boolean; max?: number } = {},
): MoneyInputResult {
  const max = options.max ?? MAX_AMOUNT_CENTS;
  // Spaces of every kind (a French thousands space is a narrow no-break one), and a currency sign at either end.
  const s = text
    .replace(/[\s  ]/g, "")
    .replace(/^\p{Sc}+/u, "")
    .replace(/\p{Sc}+$/u, "");
  if (!s) return { ok: false, reason: "empty" };
  if (!/^[\d.,'’]+$/.test(s) || !/^\d/.test(s)) return { ok: false, reason: "invalid" };

  const normalized = s.replace(/’/g, "'");
  const lastComma = normalized.lastIndexOf(",");
  const lastPoint = normalized.lastIndexOf(".");
  let whole: string | null;
  let fraction = "";

  if (lastComma >= 0 && lastPoint >= 0) {
    // Both: the last is the decimal separator, the other groups thousands.
    const decimal = lastComma > lastPoint ? "," : ".";
    const group = decimal === "," ? "." : ",";
    const at = normalized.lastIndexOf(decimal);
    fraction = normalized.slice(at + 1);
    whole = integerDigits(normalized.slice(0, at), [group, "'"]);
    if (!/^\d{0,2}$/.test(fraction)) return { ok: false, reason: "invalid" };
  } else if (lastComma >= 0 || lastPoint >= 0) {
    const sep = lastComma >= 0 ? "," : ".";
    const count = normalized.split(sep).length - 1;
    if (count > 1) {
      // "1.000.000": thousands only.
      whole = integerDigits(normalized, [sep]);
    } else {
      const at = normalized.indexOf(sep);
      const before = normalized.slice(0, at);
      const after = normalized.slice(at + 1);
      if (/^\d{0,2}$/.test(after)) {
        fraction = after;
        whole = integerDigits(before, ["'"]);
      } else if (/^\d{3}$/.test(after) && sep !== decimalSeparator(options.locale)) {
        whole = integerDigits(normalized, [sep]);
      } else {
        return { ok: false, reason: "invalid" };
      }
    }
  } else {
    whole = integerDigits(normalized, ["'"]);
  }

  if (whole === null || !/^\d+$/.test(whole)) return { ok: false, reason: "invalid" };
  const digits = whole.replace(/^0+(?=\d)/, "");
  if (digits.length > 12) return { ok: false, reason: "too_large" };
  const cents = Number(digits) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) return { ok: false, reason: "too_large" };
  if (cents > max) return { ok: false, reason: "too_large" };
  if (cents === 0 && !options.allowZero) return { ok: false, reason: "zero" };
  return { ok: true, cents };
}

/**
 * An amount put back into a field to be edited: "7,50" or "5" on a German
 * screen, "7.50" on an English one, never with thousands separators -- so it
 * reads back through parseMoneyInput as the same cents.
 */
export function formatAmountForInput(cents: number, locale?: string): string {
  const whole = cents % 100 === 0;
  try {
    return new Intl.NumberFormat(locale, {
      useGrouping: false,
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(cents / 100);
  } catch {
    // An unknown locale: plain digits with a point, which parseMoneyInput reads on every screen.
    const units = Math.trunc(cents / 100);
    return whole ? String(units) : `${units}.${String(cents % 100).padStart(2, "0")}`;
  }
}

/** The currency's own sign on this screen ("€", "CHF", "kr."), for a field's label. */
export function currencySymbol(currency: string, locale?: string): string {
  try {
    return (
      new Intl.NumberFormat(locale, { style: "currency", currency }).formatToParts(1).find((p) => p.type === "currency")?.value ??
      currency
    );
  } catch {
    return currency;
  }
}

/** The server's check: whole cents, more than 0, at most the cap. Signed when `signed` (a withdrawal is negative). */
export function validAllowanceCents(value: unknown): value is number {
  // An allowance may be 0 (switched off); otherwise as validCents.
  return value === 0 || validCents(value);
}

export function validCents(value: unknown, signed = false): value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) return false;
  const size = signed ? Math.abs(value) : value;
  return size > 0 && size <= MAX_AMOUNT_CENTS;
}
