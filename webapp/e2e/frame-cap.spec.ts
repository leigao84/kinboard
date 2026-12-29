import { expect, test } from "@playwright/test";
import { frameDue } from "../src/lib/frame-cap";

/**
 * The 30 fps cap of the weather and the creatures, on the timestamps real
 * screens give: a multiple of the screen's own frame, rounded as the browser
 * rounds them. The draws must come evenly, and at 60 Hz thirty times a second.
 */

/** The gaps between draws over ten seconds on a screen of `hz`, with timestamps rounded to `round` ms. */
function gaps(hz: number, round: number): number[] {
  const out: number[] = [];
  let last = 0;
  for (let n = 1; n < hz * 10; n++) {
    const t = Math.round((n * 1000) / hz / round) * round;
    if (!frameDue(t, last)) continue;
    out.push(t - last);
    last = t;
  }
  return out;
}

for (const [hz, frames] of [[59.94, 2], [60, 2], [75, 3], [90, 3], [120, 4]] as const) {
  for (const round of [0.1, 1]) {
    test(`${hz} Hz, clock rounded to ${round} ms: every ${frames} frames, evenly`, () => {
      const all = gaps(hz, round);
      const want = (frames * 1000) / hz;
      expect(Math.max(...all)).toBeLessThanOrEqual(want + round + 0.01);
      expect(Math.min(...all)).toBeGreaterThanOrEqual(want - round - 0.01);
      expect(all.length / 10).toBeCloseTo(hz / frames, 0);
    });
  }
}
