import { retryDelay } from "@/lib/camera-live";

/**
 * Which of a camera's two streams to show: the large one, or the small one for
 * a connection that cannot carry it (lib/camera-small-stream.ts).
 *
 * The device's address is only where it starts: behind a VPN, a proxy or
 * Docker's own one, every device can look as if it were at home, or none. So
 * the live connection decides. This file is the decision alone, from numbers a
 * browser reports, with no clock, browser or React in it;
 * lib/camera-switch.ts carries it out.
 */

export type CameraStream = "large" | "small";
export type QualityChoice = "auto" | "high" | "low";

/** What one look at a connection found. The counts run from its start. */
export interface VideoSample {
  /** Milliseconds, on any clock that only runs forward. */
  at: number;
  received: number;
  lost: number;
  decoded: number;
  /** The browser's own count of freezes; null in one that has none. */
  freezes: number | null;
}

/** The start values, tuned on a connection narrowed on purpose (e2e/fixtures/camera-quality-recordings.json). */
export const QUALITY = {
  /** How often the connection is looked at. */
  sampleMs: 1_000,
  /** This many bad looks out of the last `window` and the connection is weak. */
  window: 6,
  bad: 3,
  /** Lost packets, as a share, from which a look is bad. */
  loss: 0.05,
  /** Fewer decoded frames than this share of what is usual here, and it is bad. */
  slow: 0.4,
  /** No first picture after this long, although connected, is bad. */
  firstPictureMs: 5_000,
  /** The quiet time on the small stream before the large one is tried. Doubles with each failed try. */
  quietMs: 60_000,
  quietMaxMs: 30 * 60_000,
  /** The large stream held this long: the next weakness is a new one, not the same try failing. */
  provenMs: 10 * 60_000,
  /** A connection that ran this long and is lost is opened again as it was. */
  ranMs: 30_000,
  /**
   * A try of the large stream is looked at more often: on a connection that is
   * too weak it disturbs the small one until it is stopped. So many good looks
   * in a row before it is shown.
   */
  trySampleMs: 500,
  goodBeforeUp: 5,
} as const;

/** What one connection has shown so far. */
export interface Meter {
  from: number;
  last: VideoSample | null;
  seen: boolean;
  /** Decoded frames per second, the last half minute. */
  rates: readonly number[];
  /** Bad or not, the last looks. */
  recent: readonly boolean[];
}

export const freshMeter = (at: number): Meter => ({ from: at, last: null, seen: false, rates: [], recent: [] });

/** The upper quartile: what the camera sends when nothing is in the way. */
function usualRate(rates: readonly number[]): number {
  if (rates.length < 3) return 0;
  return [...rates].sort((a, b) => a - b)[Math.floor(rates.length * 0.75)];
}

/** The meter after one more look. Bad: packets lost, a freeze, far fewer frames than usual, or no first picture. */
export function measure(meter: Meter, sample: VideoSample): Meter {
  const { last } = meter;
  const seen = meter.seen || sample.decoded > 0;
  const seconds = last ? (sample.at - last.at) / 1000 : 0;
  // The first look, a clock that stood still, or counts that started over: nothing to compare with.
  if (!last || seconds <= 0 || sample.received < last.received || sample.decoded < last.decoded) {
    return { ...meter, seen, last: sample };
  }
  const received = sample.received - last.received;
  // A packet that came late after all takes the count back down.
  const lost = Math.max(0, sample.lost - last.lost);
  const rate = (sample.decoded - last.decoded) / seconds;
  const usual = usualRate(meter.rates);
  const bad =
    (received + lost >= 20 && lost / (received + lost) >= QUALITY.loss) ||
    (sample.freezes !== null && last.freezes !== null && sample.freezes > last.freezes) ||
    // Only where the usual rate would have brought a few frames in this time.
    (usual * seconds >= 3 && rate < usual * QUALITY.slow) ||
    (!seen && sample.at - meter.from >= QUALITY.firstPictureMs);
  return {
    from: meter.from,
    seen,
    last: sample,
    // Frames before the first picture say nothing about the camera.
    rates: seen ? [...meter.rates, rate].slice(-30) : meter.rates,
    recent: [...meter.recent, bad].slice(-QUALITY.window),
  };
}

export const badLooks = (meter: Meter): number => meter.recent.filter(Boolean).length;
export const isWeak = (meter: Meter): boolean => badLooks(meter) >= QUALITY.bad;

/** No new frame in the last two looks. */
export const standsStill = (meter: Meter): boolean => meter.rates.length >= 2 && meter.rates.slice(-2).every((rate) => rate === 0);

/** The large stream, running unseen beside the small one: show it, give up on it, or look on. */
export function judgeTry(large: Meter, small: Meter, smallBefore: number): "show" | "give-up" | "wait" {
  // The two together are too much: the picture being watched must not suffer for the try.
  if (badLooks(large) >= 2 || badLooks(small) >= smallBefore + 2) return "give-up";
  const { recent, seen } = large;
  return seen && recent.length >= QUALITY.goodBeforeUp && !recent.slice(-QUALITY.goodBeforeUp).some(Boolean) ? "show" : "wait";
}

export interface QualityState {
  choice: QualityChoice;
  /** The stream on screen; null before the first one. */
  shown: CameraStream | null;
  shownAt: number;
  /** It has brought a picture. */
  pictured: boolean;
  /** The small stream was lost soon after its picture came, and asked for once more. */
  smallDropped: boolean;
  meter: Meter;
  /** The last bad look, or when looking began. */
  badAt: number;
  /** The connection was too weak for the large stream. */
  weak: boolean;
  /** Tries of the large stream in a row that did not last. */
  largeTries: number;
  /** The large stream on screen is such a try. */
  trying: boolean;
  /** Tries of the small stream in a row that brought no picture, and when the next one may be. */
  smallTries: number;
  smallAgainAt: number;
  /** The same for the large stream when the choice is High. */
  largeAgainAt: number;
  /** The connection on screen was lost and none is up yet: what it carried, and whether it had run for a while. */
  reopening: { stream: CameraStream; ran: boolean } | null;
  /** Which stream the viewer's next connection asks for; null leaves the first one to the server. */
  next: CameraStream | null;
  awakeAt: number;
}

export type QualityEvent =
  | { type: "choose"; choice: QualityChoice; at: number }
  /** This stream's connection is now the one on screen; `picture` when its picture is there already. */
  | { type: "shown"; stream: CameraStream; at: number; picture?: boolean }
  | { type: "measured"; sample: VideoSample }
  /** A try of this stream brought no picture, or not one that lasts. */
  | { type: "missed"; stream: CameraStream; at: number }
  /** The connection ended and is opened again; `stream` is what it carried or asked for. */
  | { type: "lost"; stream: CameraStream | null; at: number }
  /** The page is visible again. */
  | { type: "awake"; at: number };

export function startQuality(choice: QualityChoice, at: number): QualityState {
  return {
    choice, shown: null, shownAt: at, pictured: false, smallDropped: false, meter: freshMeter(at), badAt: at, weak: false, largeTries: 0, trying: false,
    smallTries: 0, smallAgainAt: 0, largeAgainAt: 0, reopening: null, awakeAt: at,
    next: choice === "auto" ? null : choice === "low" ? "small" : "large",
  };
}

/** The wait after `tries` failed ones in a row: one minute, two, four, up to half an hour. */
export function quietNeeded(tries: number): number {
  return Math.min(QUALITY.quietMs * 2 ** Math.min(tries, 10), QUALITY.quietMaxMs);
}

const otherStream = (stream: CameraStream): CameraStream => (stream === "small" ? "large" : "small");

export function nextQuality(state: QualityState, event: QualityEvent): QualityState {
  switch (event.type) {
    case "choose": {
      // A choice is a wish for now: old waits do not hold it up.
      const fresh = startQuality(event.choice, event.at);
      return {
        ...fresh,
        shown: state.shown, shownAt: state.shownAt, pictured: state.pictured, awakeAt: state.awakeAt,
        next: fresh.next ?? state.shown,
        // Automatic from the small stream: the large one is tried at once.
        badAt: event.at - QUALITY.quietMs,
      };
    }

    case "shown": {
      // After a loss the other stream came up: now it is known that the first
      // one did not. A large one that had run in Automatic is tried again
      // after the usual minute all the same: the camera may just have been off.
      const gone = state.reopening?.stream === event.stream ? null : state.reopening;
      const outage = gone?.ran && gone.stream === "large" && state.choice === "auto";
      const before = gone && !outage ? nextQuality(state, { type: "missed", stream: gone.stream, at: event.at }) : state;
      return {
        ...before,
        reopening: null,
        shown: event.stream, shownAt: event.at, pictured: event.picture ?? false, next: event.stream, meter: freshMeter(event.at), badAt: event.at,
        weak: event.stream === "small" && before.weak,
        trying: event.stream === "large" && state.shown === "small",
        // It came up, looked good, and did not last.
        smallTries: event.stream === "small" && event.picture ? 0 : before.smallTries,
        largeTries: before.largeTries + (event.stream === "small" && before.trying && state.choice === "auto" ? 1 : 0),
      };
    }

    case "measured": {
      const meter = measure(state.meter, event.sample);
      const bad = meter.recent.length > 0 && meter.last !== state.meter.last && meter.recent.at(-1) === true;
      const held = state.shown === "large" && event.sample.at - state.shownAt >= QUALITY.provenMs;
      return {
        ...state,
        meter,
        pictured: state.pictured || meter.seen,
        badAt: bad ? event.sample.at : state.badAt,
        weak: state.weak || (state.choice === "auto" && isWeak(meter)),
        largeTries: held ? 0 : state.largeTries,
        trying: state.trying && !held,
        smallTries: state.shown === "small" && meter.seen ? 0 : state.smallTries,
      };
    }

    case "missed":
      return event.stream === "small"
        ? { ...state, smallTries: state.smallTries + 1, smallAgainAt: event.at + quietNeeded(state.smallTries), next: "large" }
        : {
            ...state,
            largeTries: state.largeTries + 1, badAt: event.at, trying: false,
            largeAgainAt: event.at + retryDelay(state.largeTries),
            weak: state.weak || state.choice === "auto",
            next: event.at >= state.smallAgainAt ? "small" : "large",
          };

    case "lost": {
      if (event.stream === null) return state;
      // The one opened in its place failed too: turn about from here on.
      // Which stream is at fault shows only once one of them is up.
      if (state.reopening) return { ...state, next: otherStream(event.stream) };
      // A long-running connection that dropped says nothing against its
      // stream, nor does one that ended while nobody was looking.
      const held = event.stream === state.shown && event.at - state.shownAt >= QUALITY.ranMs;
      // The small one is there for lines that drop: once its picture came, a
      // short run is enough. Only once in a row, or one that keeps stalling
      // would never give way.
      const dropped = event.stream === "small" && state.shown === "small" && state.pictured && !held;
      const ran = event.at - state.awakeAt < 1_000 || held || (dropped && !state.smallDropped);
      return {
        ...state,
        smallDropped: dropped,
        // With High a large one that comes and does not hold counts as a failed try.
        largeTries: held && event.stream === "large" && state.choice === "high" ? 0 : state.largeTries,
        reopening: { stream: event.stream, ran },
        next: ran ? event.stream : otherStream(event.stream),
        smallTries: ran && event.stream === "small" ? 0 : state.smallTries,
      };
    }

    case "awake":
      return { ...state, meter: freshMeter(event.at), badAt: event.at, awakeAt: event.at };
  }
}

/** The stream that should be on screen now. The same as `shown` leaves things alone. */
export function wantedStream(state: QualityState, at: number): CameraStream | null {
  const smallMay = at >= state.smallAgainAt;
  // Not coming: what is there stays until the next try.
  if (state.choice === "high") return at >= state.largeAgainAt ? "large" : state.shown;
  if (state.choice === "low") return smallMay ? "small" : "large";
  if (state.shown === "large") return isWeak(state.meter) && smallMay ? "small" : "large";
  if (state.shown === "small") return at - state.badAt >= quietNeeded(state.largeTries) ? "large" : "small";
  return null;
}

/** What the viewer's own next connection asks the server for. */
export function requestedQuality({ next }: QualityState): QualityChoice {
  if (next === null) return "auto";
  return next === "small" ? "low" : "high";
}

/** The fields read from an `RTCStatsReport` entry, whose values are untyped. */
interface InboundStats {
  type?: string;
  kind?: string;
  /** Older Chromium's name for `kind`. */
  mediaType?: string;
  packetsReceived?: number;
  packetsLost?: number;
  framesDecoded?: number;
  freezeCount?: number;
}

/** The numbers above out of `RTCPeerConnection.getStats()`; null when it carries no video. */
export function videoSample(report: { forEach(cb: (entry: unknown) => void): void }, at: number): VideoSample | null {
  let sample: VideoSample | null = null;
  report.forEach((entry) => {
    const stats = entry as InboundStats | null;
    if (stats?.type !== "inbound-rtp" || (stats.kind ?? stats.mediaType) !== "video") return;
    sample = {
      at,
      received: stats.packetsReceived ?? 0,
      lost: stats.packetsLost ?? 0,
      decoded: stats.framesDecoded ?? 0,
      freezes: typeof stats.freezeCount === "number" ? stats.freezeCount : null,
    };
  });
  return sample;
}
