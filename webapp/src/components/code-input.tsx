"use client";

import { useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

interface CodeInputProps {
  /** Empty cells keep their index when a character in the middle is cleared. */
  value: readonly string[];
  onChange: (cells: string[]) => void;
  disabled?: boolean;
  length?: number;
  onComplete?: () => void;
  /** Marks every cell as invalid — the field itself should show the failure,
      not just a message elsewhere on the form. */
  invalid?: boolean;
  className?: string;
}

/** Allowed join-code characters: A–Z and 0–9 (matches generateJoinCode). */
function sanitize(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function CodeInput({
  value,
  onChange,
  length = 6,
  onComplete,
  invalid = false,
  disabled = false,
  className,
}: CodeInputProps) {
  const t = useTranslations("join");
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const chars = Array.from({ length }, (_, i) => value[i] ?? "");

  const commit = (next: string[]) => {
    onChange(next);
    if (next.every(Boolean)) onComplete?.();
  };

  const focusCell = (i: number) => {
    const clamped = Math.max(0, Math.min(length - 1, i));
    refs.current[clamped]?.focus();
    refs.current[clamped]?.select();
  };

  const clearCell = (index: number) => {
    const next = chars.slice();
    next[index] = "";
    commit(next);
    focusCell(index);
  };

  const insert = (index: number, raw: string) => {
    const cleaned = sanitize(raw);
    if (!cleaned) return;
    // A complete code (including OS autofill) replaces the whole field.
    // A partial paste starts at the selected cell and keeps the suffix.
    const start = cleaned.length >= length ? 0 : index;
    const next = chars.slice();
    const part = cleaned.slice(0, length - start);
    next.splice(start, part.length, ...part);
    commit(next);
    focusCell(start + part.length);
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
    if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      clearCell(e.key === "Backspace" && !chars[index] && index > 0 ? index - 1 : index);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      focusCell(index + (e.key === "ArrowLeft" ? -1 : 1));
    } else if (/^[A-Za-z0-9]$/.test(e.key)) {
      // Retyping the same character also advances even though its value is unchanged.
      e.preventDefault();
      insert(index, e.key);
    }
  };

  const handlePaste = (index: number, e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    insert(index, e.clipboardData.getData("text"));
  };

  return (
    <div className={cn("flex gap-1.5 sm:gap-2", className)}>
      {chars.map((char, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          value={char}
          inputMode="text"
          autoCapitalize="characters"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          disabled={disabled}
          spellCheck={false}
          id={i === 0 ? "join-code" : undefined}
          aria-label={t("codeCharacter", { number: i + 1 })}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? "join-code-error" : undefined}
          onChange={(e) => {
            const raw = e.currentTarget.value;
            if (!raw) clearCell(i);
            else insert(i, raw.length === 2 && raw[0] === char ? raw[1] : raw);
          }}
          onKeyDown={(e) => handleKeyDown(i, e)}
          onPaste={(e) => handlePaste(i, e)}
          onClick={(e) => e.currentTarget.select()}
          onFocus={(e) => e.target.select()}
          className={cn(
            "h-16 min-w-0 flex-1 rounded-xl border bg-card text-center font-mono text-2xl font-bold uppercase text-foreground",
            "transition-colors focus-visible:outline-none focus-visible:border-primary",
            "focus-visible:ring-2 focus-visible:ring-primary/30",
            char ? "border-primary/40" : "border-border",
            invalid && "border-destructive text-destructive",
          )}
        />
      ))}
    </div>
  );
}
