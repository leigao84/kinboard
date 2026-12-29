"use client";

import { TYPE } from "@/components/type-scale";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { ChevronLeft } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { usePageTitle } from "@/hooks/use-page-title";
import { usePageBack } from "@/hooks/use-page-memory";
import { pageNameKey, settingsBackHref } from "@/lib/constants";

interface PageHeaderProps {
  /** Lucide icon rendered in the standard tinted container. Ignored if `iconSlot` is provided. */
  icon?: LucideIcon;
  /** Custom visual that replaces the standard icon container entirely (e.g. a progress ring SVG). */
  iconSlot?: ReactNode;
  /** Plain text: it is the heading and the name of the browser tab (usePageTitle). */
  title: string;
  subtitle?: ReactNode;
  backHref?: string;
  /**
   * Names where `backHref` goes, for assistive tech and the tooltip.
   *
   * Only for a page opened through the bar or by its address: from another
   * page, the arrow leads back there and is named after it (usePageBack).
   *
   * Settings sub-pages receive their parent destination automatically. Supply
   * this label with an explicit `backHref` on other page hierarchies.
   */
  backLabel?: string;
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({
  icon: Icon,
  iconSlot,
  title,
  subtitle,
  backHref,
  backLabel,
  actions,
  className = "",
}: PageHeaderProps) {
  usePageTitle(title);
  const t = useTranslations("components");
  const settingsT = useTranslations("settings");
  const pathname = usePathname();
  const settingsBack = pathname.startsWith("/settings/")
    ? settingsBackHref(pathname)
    : undefined;
  const tNav = useTranslations("nav");
  const parent = backHref ?? settingsBack;
  const back = usePageBack(parent);
  const cameFrom = back.from && pageNameKey(back.from);
  // The parent's name only while the arrow leads there; a page without a name of its own is just "Back".
  const toParent = !back.from || back.from === parent?.split(/[?#]/)[0];
  const parentLabel = backLabel ?? (settingsBack ? settingsT("layoutBackLabel") : undefined);
  const resolvedBackLabel = cameFrom ? tNav(cameFrom) : toParent ? parentLabel : undefined;
  // Settings sub-pages keep their header (back button and name) in view while
  // a long page scrolls (#282). It gets its backdrop only once it is stuck, so
  // at rest it looks exactly as before.
  const sticky = settingsBack !== undefined;
  const [stuckRef, stuck] = useStuck(sticky);
  return (
    <div
      ref={stuckRef}
      data-stuck={stuck ? "" : undefined}
      className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
        sticky
          ? "sticky top-[var(--safe-top)] z-30 -mx-3 rounded-b-xl px-3 py-2 transition-[background-color,box-shadow] duration-200 data-[stuck]:bg-background data-[stuck]:shadow-sm"
          : ""
      } ${className}`}
    >
      <div className="flex items-center gap-3 min-w-0">
        {back.href && (
          // One focusable control: the link itself, styled as the icon
          // button. A button inside the link was two Tab stops for one way
          // back, the first of them without a name.
          <Button asChild variant="ghost" size="icon" className="shrink-0">
            <Link href={back.href} onClick={back.onClick} data-way-back="" title={resolvedBackLabel} aria-label={resolvedBackLabel ?? t("back")}>
              <ChevronLeft className="size-5" aria-hidden="true" />
            </Link>
          </Button>
        )}
        {iconSlot ?? (
          Icon && (
            <div className="p-2.5 rounded-2xl bg-month-primary/10 ring-1 ring-inset ring-month-primary/10 shrink-0">
              <Icon className="size-6 text-month-primary" strokeWidth={1.5} />
            </div>
          )
        )}
        <div className="min-w-0">
          <h1 className={`tracking-tight ${TYPE.pageTitle} [overflow-wrap:anywhere] sm:truncate`}>
            {title}
          </h1>
          {subtitle && (
            <div className={`${TYPE.pageSubtitle} [overflow-wrap:anywhere]`}>{subtitle}</div>
          )}
        </div>
      </div>
      {actions && (
        <div className="flex flex-wrap items-center justify-end gap-2 w-full sm:w-auto">{actions}</div>
      )}
    </div>
  );
}

/**
 * Whether a sticky element is currently held at the top of the viewport, i.e.
 * the page has scrolled past its resting place. Read on scroll, throttled to
 * one check per frame.
 */
function useStuck(enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let frame = 0;
    const check = () => {
      frame = 0;
      const el = ref.current;
      if (!el) return;
      const top = parseFloat(getComputedStyle(el).top) || 0;
      setValue(window.scrollY > 0 && el.getBoundingClientRect().top <= top + 1);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    check();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [enabled]);
  return [ref, value] as const;
}
