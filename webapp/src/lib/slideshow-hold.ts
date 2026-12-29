import { createScreenHold } from "@/lib/screen-hold";

/**
 * "A Diashow is running on this screen": a hold on the screensaver and on a
 * wall screen's walk back to Home (shell-extras.tsx).
 *
 * A running Diashow sends no touch or key, so the idle timer took it for an
 * empty room: the screensaver covered it after its timeout, and a kiosk went
 * back to Home after ten minutes. The viewer takes a hold while it plays and
 * lets go when it stops, closes or unmounts.
 */
const slideshow = createScreenHold();

export const holdForSlideshow = slideshow.hold;
export const slideshowHeld = slideshow.held;
export const subscribeSlideshowHold = slideshow.subscribe;
