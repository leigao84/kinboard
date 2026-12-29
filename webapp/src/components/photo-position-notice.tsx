"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useScreensaverSettings } from "@/hooks/use-screensaver-settings";
import { photoPlaceNamesOn } from "@/types/screensaver";

/**
 * What leaves the house because of a photo, said where photos come in: with
 * "Place names for photos" on, its position goes to a map service
 * (lib/photo-place.ts). Off, nothing is sent; `sayWhenOff` (Settings) then
 * says where to turn the names on.
 */
export function PhotoPositionNotice({ sayWhenOff = false }: { sayWhenOff?: boolean }) {
  const t = useTranslations("settings.photos");
  const { query, settings } = useScreensaverSettings();
  // Unread is not "off": say neither until the setting is known.
  if (query.data === undefined) return null;
  const on = photoPlaceNamesOn(settings);
  if (!on && !sayWhenOff) return null;
  return (
    <p className="text-xs text-muted-foreground" data-testid={on ? "photo-position-notice" : "photo-place-names-off"}>
      {t.rich(on ? "positionNotice" : "placeNamesOff", {
        link: (chunks) => (
          <Link href="/settings/screensaver#photo-place-names" className="underline underline-offset-2">
            {chunks}
          </Link>
        ),
      })}
    </p>
  );
}
