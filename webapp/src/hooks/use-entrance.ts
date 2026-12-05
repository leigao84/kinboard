"use client";

import { useMotion } from "./use-motion";

/**
 * How a Home card comes in, as framer-motion props, by this device's
 * Animations setting (lib/motion.ts, which also follows the OS):
 *
 * - full: fades in while it rises (`y`) or grows (`scale`) into place;
 * - reduced: fades in where it stands, with the same timing;
 * - off: is simply there.
 *
 * MotionConfig's reducedMotion="always" makes a transform jump instead of
 * travel, but it still draws the starting value until the transition's delay
 * is over: with Reduced, a card sat 20px below its place for half a second and
 * then jumped into it. A card on Reduced has to start where it ends.
 */
export function useEntrance({ y, scale, delay = 0, duration = 0.5 }: { y?: number; scale?: number; delay?: number; duration?: number }) {
  const level = useMotion();
  const transition = { duration, delay };
  if (level === "full") {
    return {
      initial: { opacity: 0, ...(y !== undefined ? { y } : {}), ...(scale !== undefined ? { scale } : {}) },
      animate: { opacity: 1, ...(y !== undefined ? { y: 0 } : {}), ...(scale !== undefined ? { scale: 1 } : {}) },
      transition,
    };
  }
  if (level === "reduced") return { initial: { opacity: 0 }, animate: { opacity: 1 }, transition };
  return { initial: false as const, animate: { opacity: 1 } };
}
