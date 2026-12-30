import { FRAME_MS } from "@/lib/frame-cap";

/**
 * How much the moving scenes -- the weather, a festival's visitor, the
 * creatures -- ask of this device. It starts at everything; a device whose
 * frames come late for a while goes one step down, and stays there:
 *
 * 1. fewer particles,
 * 2. a lower frame rate as well,
 * 3. a still picture.
 *
 * It never goes up again by itself: a scene that is smooth because it does
 * less would be asked for more, stutter, and go down again, for ever. The
 * family can, in Settings -> Design -> Animations; "full" then means full,
 * and nothing is measured any more.
 *
 * Kept per device, like the Animations switch (lib/motion.ts), which decides
 * first: with Reduced or Off nothing here moves in the first place.
 *
 * No Raspberry Pi was at hand: measured in a browser with a throttled
 * processor and no graphics chip (docs/rfc/020-festival-decorations.md, 7.1).
 * The limits are set from what they must not catch: a screen of 24 to 30 Hz,
 * a phone saving power, a page that is still loading.
 */
export type Effort = 0 | 1 | 2 | 3;
export const FEWER: Effort = 1;
export const SLOWER: Effort = 2;
export const STILL: Effort = 3;

export interface EffectsState {
  level: Effort;
  /** The family asked for full effects whatever the frames do. */
  full: boolean;
}

export const EFFECTS_STORAGE_KEY = "tiedenwerk_effects";
const ALL: EffectsState = { level: 0, full: false };

function parse(raw: string | null): EffectsState {
  if (raw === "full") return { level: 0, full: true };
  return raw === "1" || raw === "2" || raw === "3" ? { level: Number(raw) as Effort, full: false } : ALL;
}

let state: EffectsState | null = null;
const listeners = new Set<() => void>();

/** This device's state. Kept in memory: the scenes ask every frame. */
export function effectsState(): EffectsState {
  if (typeof window === "undefined") return ALL;
  if (!state) {
    try {
      state = parse(window.localStorage.getItem(EFFECTS_STORAGE_KEY));
    } catch {
      state = ALL;
    }
  }
  return state;
}

export const effortLevel = (): Effort => effectsState().level;

function set(next: EffectsState) {
  state = next;
  try {
    if (next.full) window.localStorage.setItem(EFFECTS_STORAGE_KEY, "full");
    else if (next.level > 0) window.localStorage.setItem(EFFECTS_STORAGE_KEY, String(next.level));
    else window.localStorage.removeItem(EFFECTS_STORAGE_KEY);
  } catch {
    // Private mode or a full store: until the page is loaded again, then.
  }
  for (const listener of [...listeners]) listener();
}

/** Another window of this device changed it. */
function onStorage(event: StorageEvent) {
  if (event.key !== EFFECTS_STORAGE_KEY && event.key !== null) return;
  state = null;
  for (const listener of [...listeners]) listener();
}

export function subscribeEffects(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

/** Full effects from now on, measured no more. */
export const chooseFullEffects = () => set({ level: 0, full: true });
/** Full effects, and down again if the device cannot keep up. */
export const chooseMeasuredEffects = () => set(ALL);

/** The time between two draws. */
export const effortFrameMs = (level: Effort): number => (level >= SLOWER ? 1000 / 15 : FRAME_MS);

/**
 * Late, at each level, is a typical gap above this. 30 pictures a second are
 * meant (15 from step 2): these are 19, 22 and 10. Step 1 is stricter: a
 * screen of 60 Hz draws every 50 or 67 ms there and nothing in between, and a
 * device that wavers between the two would stay at an uneven 17 a second,
 * where step 2 gives it an even 15. A screen of 40 Hz, whose 50 ms are fine,
 * never gets to step 1.
 */
const LATE_MS: Record<Effort, number> = { 0: 52, 1: 46, 2: 100, 3: Infinity };
/** One finding: the typical gap of this much drawing. */
export const WINDOW_MS = 5_000;
/** This many late ones in a row are a step. */
export const LATE_WINDOWS = 3;
/** Not measured: the page is still loading, or the scene has just begun. */
export const PAGE_WARM_MS = 10_000;
export const SCENE_WARM_MS = 2_000;
/** Longer than this between two frames is a pause (a screen that is off gives one a second), not a slow frame. */
const PAUSE_MS = 900;

export interface FrameMeter {
  /** The scene starts drawing, or goes on after standing still. */
  begin(now: number): void;
  /** A picture was drawn at `now` (requestAnimationFrame's time). */
  drawn(now: number): void;
}

/** Measures one scene's frames and steps down for all of them when they stay late. */
export function frameMeter(): FrameMeter {
  let level = effortLevel();
  let gaps: number[] = [];
  let measured = 0;
  let lateWindows = 0;
  let last = 0;
  let warmUntil = 0;
  const clear = () => {
    gaps = [];
    measured = 0;
  };
  return {
    begin(now) {
      last = now;
      warmUntil = Math.max(PAGE_WARM_MS, now + SCENE_WARM_MS);
    },
    drawn(now) {
      const gap = now - last;
      last = now;
      // Another scene on the page has stepped down: this one starts over, so that is one step, not two.
      if (level !== effortLevel()) {
        level = effortLevel();
        clear();
        lateWindows = 0;
        warmUntil = now + SCENE_WARM_MS;
      }
      if (now < warmUntil || effectsState().full || level === STILL) return;
      if (gap > PAUSE_MS) return;
      gaps.push(gap);
      measured += gap;
      if (measured < WINDOW_MS) return;
      // The middle one: a few long frames, for a page that opens or a list that loads, do not count.
      const typical = gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
      clear();
      lateWindows = typical > LATE_MS[level] ? lateWindows + 1 : 0;
      if (lateWindows >= LATE_WINDOWS) set({ level: (level + 1) as Effort, full: false });
    },
  };
}
