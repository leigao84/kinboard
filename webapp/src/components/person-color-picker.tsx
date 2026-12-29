"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { useTranslations } from "next-intl";
import { PERSON_COLORS, personColorKey } from "@/lib/person-color";

interface PersonColorPickerProps {
  value: string;
  onChange: (hex: string) => void;
  className?: string;
}

export function PersonColorPicker({ value, onChange, className }: PersonColorPickerProps) {
  const t = useTranslations("personColor");
  // A stored colour from outside the palette gets a swatch of its own, and
  // keeps it while the picker is open, so trying another one can be undone.
  const [initial] = useState(value);
  const custom = [value, initial].find((hex) => hex && !personColorKey(hex));
  const swatches = custom ? [...PERSON_COLORS, { key: "custom", hex: custom }] : PERSON_COLORS;
  return (
    <div
      role="radiogroup"
      aria-label={t("legend")}
      className={cn("flex flex-wrap items-center gap-2", className)}
    >
      {swatches.map(({ key, hex }) => {
        const selected = value.toLowerCase() === hex.toLowerCase();
        return (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={t(key)}
            onClick={() => onChange(hex)}
            className={cn(
              "size-7 rounded-full transition-[box-shadow,transform] active:scale-95",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
              // Important: the app takes the ring off anything focused by a tap
              // (globals.css), which hid the choice just made.
              selected && "!ring-2 ring-offset-2 ring-offset-card",
            )}
            style={{
              backgroundColor: hex,
              ...(selected ? { ["--tw-ring-color" as string]: hex } : {}),
            }}
          />
        );
      })}
    </div>
  );
}
