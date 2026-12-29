"use client";

import { useEffect, useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronDown, Gauge } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { QualityView } from "@/hooks/use-camera-quality";
import { cn } from "@/lib/utils";

/** Automatic, High or Low in the full-screen view of a camera with a small stream. */
export function CameraQualityMenu({ quality }: { quality: QualityView }) {
  const t = useTranslations("components.cameraViewer");
  const { choice, choose, shown, weak, smallMissing, largeMissing } = quality;
  const names = { auto: t("qualityAuto"), high: t("qualityHigh"), low: t("qualityLow") };
  const hints = {
    // What Automatic shows right now, and why.
    auto: choice !== "auto" || shown !== "small" ? t("qualityAutoHint") : weak ? t("qualityAutoWeakHint") : t("qualityAutoStartHint"),
    high: choice === "high" && shown === "small" && largeMissing ? t("qualityHighMissingHint") : t("qualityHighHint"),
    low: choice === "low" && shown === "large" && smallMissing ? t("qualityLowMissingHint") : t("qualityLowHint"),
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-11 px-2.5 md:h-12 md:px-3" aria-label={t("qualityAria", { choice: names[choice] })}>
          <Gauge className="size-4" aria-hidden="true" />
          {names[choice]}
          <ChevronDown className="size-4 opacity-60" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={12} className="w-[min(20rem,calc(100vw-1.5rem))] rounded-xl p-1.5">
        <DropdownMenuLabel className="px-3 text-xs font-medium text-muted-foreground">{t("quality")}</DropdownMenuLabel>
        {(["auto", "high", "low"] as const).map((option) => (
          <DropdownMenuItem
            key={option}
            role="menuitemradio"
            aria-checked={option === choice}
            onSelect={() => choose(option)}
            className="min-h-12 gap-3 rounded-lg px-3 py-2"
          >
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{names[option]}</span>
              <span className="block text-xs text-muted-foreground">{hints[option]}</span>
            </span>
            <Check className={cn("text-primary-strong", option !== choice && "invisible")} aria-hidden="true" />
          </DropdownMenuItem>
        ))}
        <p className="mt-1 border-t px-3 pb-1.5 pt-2.5 text-xs text-muted-foreground">{t("qualityDeviceNote")}</p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const NOTE_MS = 6_000;

/** Says on the picture, for a few seconds, that the small one is there because the connection is weak. */
export function WeakConnectionNote({ quality }: { quality: QualityView }) {
  if (quality.choice !== "auto" || quality.shown !== "small" || !quality.weak) return null;
  return <PassingNote />;
}

function PassingNote() {
  const t = useTranslations("components.cameraViewer");
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setGone(true), NOTE_MS);
    return () => clearTimeout(timer);
  }, []);
  if (gone) return null;
  return (
    <p role="status" className="absolute bottom-3 left-3 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-full bg-black/70 px-3 py-1.5 text-sm text-white">
      <Gauge className="size-4 shrink-0" aria-hidden="true" />
      {t("qualityWeakNote")}
    </p>
  );
}

/** The last picture over the video while its connection is being changed (use-camera-quality.ts shows it). */
export function LastPicture({ canvasRef }: { canvasRef: RefObject<HTMLCanvasElement | null> }) {
  return <canvas ref={canvasRef} aria-hidden="true" data-camera-cover="" className="pointer-events-none invisible absolute inset-0 size-full object-contain" />;
}
