"use client";

import { Repeat, Repeat1, Shuffle } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import type { MediaCommand, MediaPlayerState, RepeatMode } from "@/plugins/media/types";

const AFTER: Record<RepeatMode, RepeatMode> = { off: "all", all: "one", one: "off" };

interface OrderProps {
  state: MediaPlayerState;
  send: (command: MediaCommand) => Promise<unknown>;
  /** With its word beside the icon, as over the queue; else the icon alone. */
  labelled?: boolean;
  className?: string;
}

const chip = "h-auto min-h-11 rounded-full border border-border px-3.5 text-[0.9375rem]";
const chipOn = "border-primary bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground";
const iconOn = "bg-primary/[0.08] text-primary-strong";

/** Drawn only for a player that says it can. */
export function ShuffleButton({ state, send, labelled, className }: OrderProps) {
  const t = useTranslations("media");
  if (!state.capabilities.includes("shuffle")) return null;
  const on = state.shuffle === true;
  return (
    <Button
      variant="ghost"
      size={labelled ? "default" : "icon"}
      className={cn(labelled ? chip : "[&_svg]:size-5", on && (labelled ? chipOn : iconOn), className)}
      aria-label={labelled ? undefined : t("shuffle")}
      aria-pressed={on}
      onClick={() => void send({ kind: "shuffle", on: !on })}
    >
      <Shuffle aria-hidden="true" />
      {labelled && t("shuffle")}
    </Button>
  );
}

/** One button for off, all and one: its name says which it is. */
export function RepeatButton({ state, send, labelled, className }: OrderProps) {
  const t = useTranslations("media");
  if (!state.capabilities.includes("repeat")) return null;
  const mode = state.repeat ?? "off";
  const Icon = mode === "one" ? Repeat1 : Repeat;
  return (
    <Button
      variant="ghost"
      size={labelled ? "default" : "icon"}
      className={cn(labelled ? chip : "[&_svg]:size-5", mode !== "off" && (labelled ? chipOn : iconOn), className)}
      aria-label={t(`repeatMode.${mode}`)}
      onClick={() => void send({ kind: "repeat", mode: AFTER[mode] })}
    >
      <Icon aria-hidden="true" />
      {labelled && t("repeat")}
    </Button>
  );
}
