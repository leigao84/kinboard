"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { encode } from "uqr";
import { useBrowserValue } from "@/hooks/use-browser-value";
import { joinLink } from "@/lib/join-link";

/** The QR code that opens the join page with the family code filled in (lib/join-link.ts). */
export function JoinQr({ code, hint }: { code: string; /** false: the text beside it says what the code is for. */ hint?: boolean }) {
  const t = useTranslations("join");
  const origin = useBrowserValue(() => window.location.origin, "");
  if (!origin) return null;
  const link = joinLink(origin, code);
  return link ? <LinkQr link={link} hint={hint} /> : <p className="text-sm text-muted-foreground" data-testid="join-qr-unavailable">{t("qrLoopback")}</p>;
}

export function LinkQr({ link, hint = true }: { link: string; hint?: boolean }) {
  const t = useTranslations("join");
  const { path, size } = useMemo(() => {
    // Four modules of white around it, as the standard asks for.
    const { data, size } = encode(link, { ecc: "M", border: 4 });
    return { size, path: data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ""))).join("") };
  }, [link]);

  return (
    <figure className="flex flex-col items-center gap-2" data-testid="join-qr">
      {/* Black on white in the dark theme too: cameras read it that way round. */}
      <svg
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={t("qrAlt")}
        shapeRendering="crispEdges"
        className="w-full max-w-56 rounded-xl bg-white"
      >
        <path d={path} fill="#000" />
      </svg>
      {hint && <figcaption className="text-center text-sm text-muted-foreground">{t("qrHint")}</figcaption>}
    </figure>
  );
}
