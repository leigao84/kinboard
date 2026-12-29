"use client";

import { useEffect, useState } from "react";
import { NIGHT_CLOCK_MS, nightClockSpot } from "@/lib/screensaver-night";

/** How long the clock takes to fade out, and to fade back in. */
const FADE_MS = 2000;

/**
 * The screensaver's clock at night, alone on black. Its digits stay lit for
 * ten hours, night after night, so the few pixels the daytime layout drifts by
 * would leave most of them where they are: here the clock fades out and comes
 * back somewhere else on the screen instead. It stays above the sleeping
 * creatures (--idle-creature-floor).
 */
export function NightClock({ hours, minutes }: { hours: string; minutes: string }) {
  // Counted on the clock on the wall, not from zero: a screen woken and left
  // again goes on from where it was, rather than starting at one spot each time.
  const [step, setStep] = useState(() => Math.floor(Date.now() / NIGHT_CLOCK_MS));
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    let back: ReturnType<typeof setTimeout> | undefined;
    const timer = setInterval(() => {
      setMoving(true);
      back = setTimeout(() => {
        setStep((s) => s + 1);
        setMoving(false);
      }, FADE_MS);
    }, NIGHT_CLOCK_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(back);
    };
  }, []);
  const { x, y } = nightClockSpot(step);

  return (
    <div className="absolute inset-x-[4vw] top-[4vh] bottom-[calc(4vh+var(--idle-creature-floor,0px))]">
      <span
        className="absolute whitespace-nowrap font-display font-light text-white/35 clock-display tracking-tighter leading-none text-[clamp(5rem,18vw,12rem)]"
        style={{
          // A share of the room left over: 0 is one edge, 1 the other, whatever the digits' size.
          left: `${x * 100}%`,
          top: `${y * 100}%`,
          translate: `${-x * 100}% ${-y * 100}%`,
          opacity: moving ? 0 : 1,
          transition: `opacity ${FADE_MS}ms ease-in-out`,
        }}
        data-testid="night-clock-digits"
      >
        {hours}
        <span className="mx-1 text-white/20 landscape:lg:mx-2">:</span>
        {minutes}
      </span>
    </div>
  );
}
