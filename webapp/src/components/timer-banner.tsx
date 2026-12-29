"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Check, Timer as TimerIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBannerSpace } from "@/hooks/use-banner-space";
import { useStopTimer, useTimerAlarms } from "@/hooks/use-timers";
import { isSafetyBannerSkipPath } from "@/lib/shell-paths";

/** Lines at once; the next one shows when one of these is dismissed. */
const MAX_LINES = 3;

/**
 * A timer that has run out, on every page: its label and a button that stops
 * it. The timers' own card is only on Home, and a kitchen timer runs out
 * just as often while the screen shows the recipe. Shown whether or not the
 * tone can sound (TimerAlarm): a browser nobody has touched since it loaded
 * plays nothing, and then this is the alarm.
 *
 * One quiet line that does not move or blink; the wall screen hangs in a
 * room people live in. It stays until somebody dismisses it, on any screen,
 * for at most an hour (BANNER_FOR_MS).
 */
export function TimerBanner() {
  const t = useTranslations("timers");
  const pathname = usePathname();
  const { banner } = useTimerAlarms();
  const stop = useStopTimer();
  const ref = useRef<HTMLDivElement>(null);
  const shown = banner.length > 0 && !isSafetyBannerSkipPath(pathname);
  useBannerSpace(ref, shown ? "timer" : null);

  // An open dialog makes the page under it inert and closes on a press
  // outside it. Stopping the timer must work over one and leave it, with
  // whatever is typed in it, open. A listener of its own: Radix listens on
  // the document, and so does React, whose stopPropagation comes too late.
  useEffect(() => {
    const el = ref.current;
    if (!shown || !el) return;
    const keepDialogOpen = (event: Event) => event.stopPropagation();
    el.addEventListener("pointerdown", keepDialogOpen);
    return () => el.removeEventListener("pointerdown", keepDialogOpen);
  }, [shown]);
  if (!shown) return null;

  return (
    <div
      ref={ref}
      role="alert"
      data-testid="timer-banner"
      className="pointer-events-auto border-b border-border bg-background text-foreground elev-md"
    >
      <ul className="flex flex-col divide-y divide-border bg-primary/10 px-4 md:px-6 lg:px-8">
        {banner.slice(0, MAX_LINES).map((timer) => (
          <li key={timer.id} className="flex min-h-14 items-center gap-3 py-1.5">
            <TimerIcon className="size-5 shrink-0 text-primary" aria-hidden="true" />
            <p className="flex min-w-0 flex-1 flex-wrap gap-x-2 text-base">
              <span className="font-semibold">{t("finished")}</span>
              {timer.label && <span className="min-w-0 [overflow-wrap:anywhere] line-clamp-2">{timer.label}</span>}
            </p>
            <Button className="shrink-0" onClick={() => stop(timer.id)}>
              <Check aria-hidden="true" />
              {t("dismiss")}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
