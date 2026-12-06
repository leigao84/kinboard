"use client";

import { useRef } from "react";
import { useTranslations } from "next-intl";
import { useFitToBox } from "@/hooks/use-fit-to-box";
import { valueBox } from "@/lib/layouts/grid";
import { composePhotoInfoLine } from "@/lib/photo-info";
import { useScreensaverDataContext } from "@/components/layouts/screensaver-data-context";
import { useScreensaverSettings } from "@/hooks/use-screensaver-settings";
import { NotSetUp, ValueFrame, type SaverWidgetProps } from "./shared";

/**
 * The line about the photo being shown — "Photo taken on 2025/03/14 in
 * Paris, France", with its caption after it — as a widget. The built-in
 * screensaver prints it under the photo; a designed one shows it in the
 * box the family gave it, like the photo counter beside the built-in's
 * corner one. The facts are the current photo's, from the same data
 * every widget reads (the screensaver's photo cache, keyed by photo, so
 * the line is always the showing photo's own), and the sentence is
 * composed by the same function as the built-in's line, so the two
 * never word it differently. The Photo information switch (Settings →
 * Screensaver) governs both: off, the widget shows nothing, as the
 * built-in shows no line.
 */
export function PhotoInfoWidget({ item, box, editing }: SaverWidgetProps) {
  const { currentPhotoMetadata, currentPhotoDateLabel, photoCount, photosLoading } = useScreensaverDataContext();
  const { settings } = useScreensaverSettings();
  const t = useTranslations("components.layouts");
  const ts = useTranslations("components.screensaver");
  const ref = useRef<HTMLSpanElement>(null);
  const showPhotoInfo = settings.showPhotoInfo ?? true;
  const segments = showPhotoInfo
    ? composePhotoInfoLine(
        {
          dateLabel: currentPhotoDateLabel,
          location: currentPhotoMetadata?.location,
          description: currentPhotoMetadata?.description,
        },
        {
          withPlace: (date, place) => ts("photoTakenOnIn", { date, place }),
          withoutPlace: (date) => ts("photoTakenOn", { date }),
        },
      )
    : [];
  const text = segments.join(" · ");
  const size = useFitToBox(ref, valueBox(box, item.text), [text]);
  if (!showPhotoInfo) return editing ? <NotSetUp text={t("notSetUp.photoInfo")} /> : null;
  // The photos are still loading: the counter's wait, so the designer
  // does not flash the hint before the first photo has had its chance.
  if (photoCount === 0 && photosLoading) return null;
  // A photo with nothing to say gets no line, as on the built-in.
  if (!text) return editing ? <NotSetUp text={t("notSetUp.photoInfo")} /> : null;
  return (
    <ValueFrame item={item} fitted={size !== null}>
      <span
        ref={ref}
        className="block w-fit shrink-0 whitespace-nowrap leading-tight text-white/40"
        style={size ? { fontSize: size } : undefined}
        data-testid="saver-widget-photo-info"
      >
        {text}
      </span>
    </ValueFrame>
  );
}
