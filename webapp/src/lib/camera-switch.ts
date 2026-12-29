import {
  badLooks,
  freshMeter,
  judgeTry,
  measure,
  nextQuality,
  QUALITY,
  requestedQuality,
  standsStill,
  startQuality,
  videoSample,
  wantedStream,
  type CameraStream,
  type Meter,
  type QualityChoice,
  type QualityEvent,
  type QualityState,
} from "@/lib/camera-quality";

/**
 * Carries out what lib/camera-quality.ts decides for one camera on screen.
 *
 * Changing the stream means a second connection beside the first: a go2rtc
 * connection plays one stream, and the new one has no picture until the
 * camera sends its next whole frame. The old picture stays up until then. On
 * a connection too weak to carry both, the old stream is closed after a few
 * seconds and its last picture stands in for it. The large stream coming
 * back is watched unseen for a few seconds first, so a try that fails is
 * never on screen.
 */

export const SWITCH = {
  /** How often a new connection is looked at for its first picture. */
  pollMs: 200,
  /** Both connections at once, before the old one makes room. */
  bridgeMs: 4_000,
  /** The same when the old picture stands still anyway: it only takes the new one's place on the line. */
  bridgeStillMs: 1_000,
  /** This many frames and the new picture moves; one alone may be all that got through. */
  frames: 3,
  /** The new stream has this long for its first picture. */
  giveUpMs: 15_000,
} as const;

/** A second connection, opened beside the one on screen. */
export interface Candidate {
  pc: RTCPeerConnection;
  /** The media, once it is there. */
  media(): MediaStream | null;
  /** Resolves with the stream the server chose, once it has answered; rejects when it did not. */
  answered: Promise<CameraStream | null>;
}

/** What the page does for it (components/camera-viewer.tsx). */
export interface SwitchHooks {
  /** The connection on screen. */
  current(): RTCPeerConnection | null;
  open(quality: QualityChoice): Candidate;
  /** Puts a candidate on screen in place of the current connection, and closes that one. */
  adopt(pc: RTCPeerConnection, media: MediaStream): void;
  /** Closes the current connection; its last picture is covered by then. */
  release(): void;
  /** Opens a connection afresh, as after a lost one. */
  restart(): void;
  /** The picture is being looked after: it does not count as frozen. */
  hold(): void;
  /** The last picture as a still over the video, and off again once the video paints. */
  cover(): void;
  uncover(): void;
  visible(): boolean;
  /** The state changed in a way the page shows. */
  changed(state: QualityState): void;
  now(): number;
}

export interface StreamSwitch {
  readonly state: QualityState;
  choose(choice: QualityChoice): void;
  /** For the viewer's own connections: what to ask for, what the server said, and that one is opened again after a loss. */
  request(): QualityChoice;
  answered(pc: RTCPeerConnection, stream: CameraStream | null): void;
  lost(): void;
  /** Stops a change that is under way, because the viewer opens a connection itself. */
  stop(): void;
  /** The page went out of sight, or came back. */
  asleep(): void;
  awake(): void;
  dispose(): void;
}

export function createStreamSwitch(choice: QualityChoice, hooks: SwitchHooks): StreamSwitch {
  let state = startQuality(choice, hooks.now());
  let disposed = false;
  /** What the viewer's own last connection asked for or was given, and which connection is measured. */
  let asked: CameraStream | null = null;
  const streams = new WeakMap<RTCPeerConnection, CameraStream>();
  let measured: RTCPeerConnection | null = null;
  let running: { cancelled: boolean; bridged: boolean; pc: RTCPeerConnection } | null = null;

  const tell = (event: QualityEvent) => {
    const before = state;
    state = nextQuality(state, event);
    if (before.choice !== state.choice || before.shown !== state.shown || before.weak !== state.weak || before.smallTries !== state.smallTries || before.largeTries !== state.largeTries) {
      hooks.changed(state);
    }
  };
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const sampleOf = (pc: RTCPeerConnection) =>
    pc.getStats().then((report) => videoSample(report, hooks.now()), () => null);

  /** Whether the change was given up from outside; its old connection may be closed by then. */
  const stop = (): boolean => {
    const run = running;
    if (!run) return false;
    running = null;
    run.cancelled = true;
    run.pc.close();
    if (run.bridged) hooks.uncover();
    return run.bridged;
  };

  /** After a change that closed the old connection: no stream failed, so this is no loss. */
  const reopen = () => {
    asked = null;
    hooks.restart();
  };

  async function change(target: CameraStream) {
    // Only Automatic tries the large stream on suspicion; a choice of High is an order.
    const trial = target === "large" && state.choice === "auto";
    const candidate = hooks.open(target === "small" ? "low" : "high");
    const { pc } = candidate;
    const run = { cancelled: false, bridged: false, pc };
    running = run;
    const began = hooks.now();
    let failed = false;
    candidate.answered.then((stream) => { if (stream !== target) failed = true; }, () => { failed = true; });
    const smallBefore = badLooks(state.meter);
    let meter: Meter = freshMeter(began);
    // The connection being replaced, looked at here too: with a fixed choice nothing else does.
    let old: Meter = state.meter;

    /** The two are too much for the line, so the old stream makes room. Not for a new one that sends nothing at all. */
    const makeRoom = (received: number) => {
      const both = hooks.now() - began;
      if (standsStill(old)) return both >= SWITCH.bridgeStillMs;
      return both >= SWITCH.bridgeMs && (received > 0 || badLooks(old) >= 2);
    };

    while (!failed && hooks.now() - began < SWITCH.giveUpMs) {
      await wait(SWITCH.pollMs);
      if (run.cancelled) return;
      if (!trial) hooks.hold();
      const sample = await sampleOf(pc);
      if (run.cancelled) return;
      const media = candidate.media();
      const picture = media !== null && (sample?.decoded ?? 0) >= SWITCH.frames;
      let show = picture;
      if (trial && sample) {
        if (!meter.last || sample.at - meter.last.at >= QUALITY.trySampleMs) meter = measure(meter, sample);
        const verdict = judgeTry(meter, state.meter, smallBefore);
        if (verdict === "give-up") break;
        show = picture && verdict === "show";
      }
      if (show) {
        running = null;
        if (!run.bridged) hooks.cover();
        hooks.adopt(pc, media!);
        hooks.uncover();
        measured = pc;
        asked = target;
        streams.set(pc, target);
        tell({ type: "shown", stream: target, at: hooks.now(), picture: true });
        return;
      }
      if (trial || run.bridged) continue;
      const before = hooks.current();
      if (before && (!old.last || hooks.now() - old.last.at >= QUALITY.sampleMs)) {
        const seen = await sampleOf(before);
        if (run.cancelled) return;
        if (seen) old = measure(old, seen);
      }
      if (makeRoom(sample?.received ?? 0)) {
        run.bridged = true;
        hooks.cover();
        hooks.release();
      }
    }
    running = null;
    pc.close();
    tell({ type: "missed", stream: target, at: hooks.now() });
    if (run.bridged) {
      reopen();
      hooks.uncover();
    }
  }

  async function look() {
    const pc = hooks.current();
    if (disposed || !pc || !hooks.visible()) return;
    if (pc.iceConnectionState !== "connected" && pc.iceConnectionState !== "completed") return;
    if (pc !== measured) {
      const stream = streams.get(pc);
      if (!stream) return;
      measured = pc;
      tell({ type: "shown", stream, at: hooks.now() });
    }
    // Nothing to find out where the choice is fixed, but whether Low has its picture.
    if (state.choice === "auto" || (state.choice === "low" && !state.pictured)) {
      const sample = await sampleOf(pc);
      if (disposed || measured !== pc || hooks.current() !== pc || !hooks.visible()) return;
      if (sample) tell({ type: "measured", sample });
    }
    if (running) return;
    const target = wantedStream(state, hooks.now());
    if (target !== null && target !== state.shown) void change(target);
  }

  const timer = setInterval(() => void look(), QUALITY.sampleMs);

  return {
    get state() {
      return state;
    },
    choose(next) {
      if (next === state.choice) return;
      const closed = stop();
      tell({ type: "choose", choice: next, at: hooks.now() });
      if (closed) reopen();
      else void look();
    },
    request() {
      const quality = requestedQuality(state);
      asked = quality === "auto" ? null : quality === "low" ? "small" : "large";
      return quality;
    },
    answered(pc, stream) {
      if (!stream) return;
      asked = stream;
      streams.set(pc, stream);
    },
    lost() {
      tell({ type: "lost", stream: asked, at: hooks.now() });
    },
    stop() {
      stop();
    },
    asleep() {
      // Out of sight the timers slow down, and a try would fail for that alone.
      if (!running?.bridged) stop();
    },
    awake() {
      tell({ type: "awake", at: hooks.now() });
    },
    dispose() {
      disposed = true;
      clearInterval(timer);
      stop();
    },
  };
}
