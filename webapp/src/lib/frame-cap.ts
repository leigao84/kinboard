/**
 * The 30 frames a second the moving scenes are held to (the weather and the
 * festivals' visitors, the creatures on Home): a wall display's Pi draws them.
 */
export const FRAME_MS = 1000 / 30;

/**
 * How much early a frame may come and still count. Two frames of a 60 Hz
 * screen are 33.3 ms by the browser's rounded clock, a hair under FRAME_MS:
 * held to the letter, every other draw slips to the third frame (50 ms), and
 * the motion judders at about 22 frames a second.
 */
const EARLY_MS = 4;

/** Whether the animation frame at `now` is due, the last one drawn at `last` (both ms, the browser's timestamps), with `every` ms between draws. */
export const frameDue = (now: number, last: number, every = FRAME_MS) => now - last >= every - EARLY_MS;
