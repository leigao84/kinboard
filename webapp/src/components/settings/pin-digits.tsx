"use client";

import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Delete } from "lucide-react";
import { cn } from "@/lib/utils";
import { grantUnlock, isPinRequired } from "@/lib/pin-session";

export const PIN_LENGTH = 4;
const EMPTY: readonly string[] = Array(PIN_LENGTH).fill("");

/**
 * A dialog that asks for the PIN: its fields and pad scroll when the screen is
 * too low for them, its buttons (the dialog's last child) stay in sight.
 */
export const pinDialog = "flex flex-col overflow-hidden";
export const pinDialogBody = "-mx-2 flex min-h-0 flex-col gap-4 overflow-y-auto px-2 pb-1";

export interface PinDigitsHandle {
  /** Empty the four fields and put the cursor in the first. */
  reset: () => void;
  /** Empty them and leave the cursor where it is. */
  clear: () => void;
  focus: () => void;
  /** A key of a pad outside this component (`pad={false}`). */
  press: (digit: string, focus: boolean) => void;
  erase: (focus: boolean) => void;
}

interface PinDigitsProps {
  /** Called once all four digits are in. */
  onComplete?: (pin: string) => void;
  /** Called with what is in the fields after every change, for a form with a button of its own. */
  onChange?: (entered: string) => void;
  disabled?: boolean;
  /** The PIN was wrong: the fields say so. */
  invalid?: boolean;
  /** The fields' ids are `<idPrefix>-0` to `-3`. */
  idPrefix?: string;
  /** Id of the text that says which PIN this is. */
  labelledBy?: string;
  /** false: a PinPad beside this one is used for it (two PINs, one pad). */
  pad?: boolean;
}

/**
 * The settings PIN's four fields with a number pad under them, wherever the
 * PIN is asked for or set: a wall screen has no keyboard. The fields take the
 * real keyboard and paste as before; the on-screen keyboard stays away
 * (`inputMode="none"`), because the pad does its work.
 *
 * The digits live in the fields and nowhere else: they are not logged, not
 * stored, and not said by the screen reader line, which only counts them.
 */
export const PinDigits = forwardRef<PinDigitsHandle, PinDigitsProps>(function PinDigits(
  { onComplete, onChange, disabled = false, invalid = false, idPrefix = "pin-digit", labelledBy, pad = true },
  ref,
) {
  const t = useTranslations("components.pin");
  const [digits, setDigits] = useState<readonly string[]>(EMPTY);
  // What the fields hold now: two quick taps can come before a render.
  const held = useRef<readonly string[]>(EMPTY);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const group = useRef<HTMLDivElement>(null);
  const [tapped, setTapped] = useState(false);

  const focusField = (index: number) => inputs.current[Math.max(0, Math.min(PIN_LENGTH - 1, index))]?.focus();

  const put = (next: readonly string[]) => {
    held.current = next;
    setDigits(next);
    const entered = next.join("");
    onChange?.(entered);
    if (entered.length === PIN_LENGTH) onComplete?.(entered);
  };

  const empty = () => {
    held.current = EMPTY;
    setDigits(EMPTY);
    setTapped(false);
    onChange?.("");
  };

  /** One typed digit, or several at once (paste, autofill), from `index` on. */
  const insert = (index: number, typed: string) => {
    if (disabled || !typed) return;
    const next = [...held.current];
    const part = typed.slice(0, PIN_LENGTH - index);
    next.splice(index, part.length, ...part);
    focusField(index + part.length);
    put(next);
  };

  const change = (index: number, value: string) => {
    const typed = value.replace(/\D/g, "");
    const before = held.current[index];
    // A second digit in a filled field replaces the first, on whichever side it was typed.
    if (before && typed.length === 2 && typed.includes(before)) return insert(index, typed.replace(before, ""));
    if (typed) return insert(index, typed);
    const next = [...held.current];
    next[index] = "";
    put(next);
  };

  const press = (digit: string, focus: boolean) => {
    const index = held.current.indexOf("");
    if (disabled || index < 0) return;
    setTapped(true);
    const next = [...held.current];
    next[index] = digit;
    if (focus) focusField(index + 1);
    put(next);
  };

  const erase = (focus: boolean) => {
    const index = held.current.map(Boolean).lastIndexOf(true);
    if (disabled || index < 0) return;
    setTapped(true);
    const next = [...held.current];
    next[index] = "";
    if (focus) focusField(index);
    put(next);
  };

  useImperativeHandle(ref, () => ({
    reset: () => {
      empty();
      setTimeout(() => focusField(0), 0);
    },
    clear: empty,
    focus: () => focusField(0),
    press,
    erase,
  }));

  const count = digits.filter(Boolean).length;
  const cursor = digits.indexOf("");

  return (
    <div
      ref={group}
      role="group"
      aria-labelledby={labelledBy}
      className="flex w-full flex-col items-center gap-3 sm:gap-4 [@media(max-height:480px)]:gap-3"
      onPaste={(e) => {
        e.preventDefault();
        const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, PIN_LENGTH);
        if (!pasted || disabled) return;
        held.current = EMPTY;
        insert(0, pasted);
      }}
      onFocus={() => {
        // On a low screen the dialog scrolls: show the pad with the field, not the field alone.
        const el = group.current;
        if (el?.closest('[role="dialog"]')) el.scrollIntoView?.({ block: "nearest" });
      }}
    >
      <div className="grid w-full max-w-[14.5rem] grid-cols-4 gap-2 sm:max-w-[16.25rem] sm:gap-3">
        {digits.map((digit, i) => (
          <input
            key={i}
            id={`${idPrefix}-${i}`}
            ref={(el) => {
              inputs.current[i] = el;
            }}
            type="password"
            inputMode="none"
            value={digit}
            disabled={disabled}
            aria-label={t("digitAria", { position: i + 1 })}
            aria-invalid={invalid || undefined}
            onChange={(e) => change(i, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Backspace" && !held.current[i] && i > 0) focusField(i - 1);
            }}
            data-pin-digit=""
            className={cn(
              "h-[3.25rem] w-full min-w-0 rounded-xl border-2 bg-background/50 text-center font-mono text-2xl outline-none sm:h-16",
              "[@media(max-height:480px)]:h-12",
              invalid ? "animate-shake border-destructive" : pad && i === cursor ? "border-primary/60" : "border-border focus:border-primary/60",
            )}
            autoComplete="off"
          />
        ))}
      </div>
      {pad && <PinPad onDigit={press} onErase={erase} disabled={disabled} />}
      <p className="sr-only" aria-live="polite">
        {tapped ? t("entered", { count }) : ""}
      </p>
    </div>
  );
});

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "erase"] as const;

/**
 * The number pad. A tap leaves the focus in the fields, so nothing on the pad
 * stays marked: a pressed key looks pressed only while the finger is on it,
 * without a hover, a focus ring or a fade that would show the digit after it.
 */
export function PinPad({
  onDigit,
  onErase,
  disabled = false,
}: {
  /** `focus` is false when a key was pressed from the keyboard, whose focus stays on the pad. */
  onDigit: (digit: string, focus: boolean) => void;
  onErase: (focus: boolean) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("components.pin");
  return (
    <div
      role="group"
      aria-label={t("padAria")}
      data-testid="pin-pad"
      className="grid w-full max-w-[17rem] touch-manipulation select-none grid-cols-3 gap-2 sm:max-w-[17.75rem] sm:gap-2.5 [@media(max-height:480px)_and_(min-width:480px)]:max-w-[22rem] [@media(max-height:480px)_and_(min-width:480px)]:grid-cols-6 [@media(max-height:480px)]:gap-2"
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        // Typing goes on while the focus is on a key of the pad.
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (/^\d$/.test(e.key)) onDigit(e.key, false);
        else if (e.key === "Backspace") onErase(false);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {KEYS.map((key) =>
        key === "" ? (
          <span key="gap" aria-hidden="true" />
        ) : (
          <button
            key={key}
            type="button"
            disabled={disabled}
            aria-label={key === "erase" ? t("erase") : undefined}
            // A click without a pointer (Enter, Space, a screen reader) has no detail.
            onClick={(e) => (key === "erase" ? onErase(e.detail > 0) : onDigit(key, e.detail > 0))}
            className={cn(
              "grid h-12 min-w-12 place-items-center rounded-2xl border text-[1.35rem] font-medium tabular-nums [-webkit-tap-highlight-color:transparent] sm:h-16 sm:text-2xl [@media(max-height:760px)]:h-12",
              key === "erase"
                ? "border-transparent text-muted-foreground active:bg-secondary"
                : "border-border bg-background/60 active:bg-secondary",
            )}
          >
            {key === "erase" ? <Delete className="size-5" strokeWidth={1.75} aria-hidden="true" /> : key}
          </button>
        ),
      )}
    </div>
  );
}

/**
 * Sets the family's settings PIN through /api/pin. "pin_required" when one
 * exists already and this device has not entered it (the caller relocks).
 */
export async function saveSettingsPin(familyId: string, pin: string): Promise<"ok" | "pin_required"> {
  const res = await fetch("/api/pin", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ family_id: familyId, action: "set", pin }),
  });
  if (await isPinRequired(res)) return "pin_required";
  if (!res.ok) throw new Error(`PIN save failed: ${res.status}`);
  // The server unlocked this device (choosing the PIN proves knowing it), so
  // the browser's unlock follows and nobody types it a third time.
  grantUnlock(familyId);
  return "ok";
}
