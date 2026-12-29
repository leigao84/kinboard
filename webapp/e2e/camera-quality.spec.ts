import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import {
  freshMeter, isWeak, judgeTry, measure, nextQuality, QUALITY, quietNeeded, requestedQuality, startQuality, videoSample, wantedStream,
  type CameraStream, type QualityChoice, type QualityState, type VideoSample,
} from "../src/lib/camera-quality";

/**
 * When a camera changes to its small stream, and back. The decision is a pure
 * function of what the browser counts, so it is checked on sequences recorded
 * from real connections (fixtures/camera-quality-recordings.json says how),
 * each also without the freeze count, which not every browser has.
 */

type Row = [at: number, received: number, lost: number, decoded: number, freezes: number];
interface Recording { from: number | null; rows: Row[] }
const recorded = JSON.parse(readFileSync("e2e/fixtures/camera-quality-recordings.json", "utf8")) as Record<string, Recording>;
const samples = (name: string, freezes = true): VideoSample[] =>
  recorded[name].rows.map(([at, received, lost, decoded, frozen]) => ({ at, received, lost, decoded, freezes: freezes ? frozen : null }));

const on = (stream: CameraStream, at = 0, choice: QualityChoice = "auto") => nextQuality(startQuality(choice, at), { type: "shown", stream, at });
const look = (state: QualityState, sample: VideoSample) => nextQuality(state, { type: "measured", sample });
/** Plays looks into a state until it wants another stream; when that was, or null. */
function until(state: QualityState, looks: VideoSample[], wanted: CameraStream): { at: number | null; state: QualityState } {
  for (const sample of looks) {
    state = look(state, sample);
    if (wantedStream(state, sample.at) === wanted) return { at: sample.at, state };
  }
  return { at: null, state };
}
/** Looks a second apart at a connection with nothing wrong. */
const good = (from: number, seconds: number, fps = 25): VideoSample[] =>
  Array.from({ length: seconds }, (_, i) => ({ at: from + i * 1000, received: i * 600, lost: 0, decoded: i * fps, freezes: 0 }));

for (const freezes of [true, false]) {
  test.describe(freezes ? "with the browser's freeze count" : "in a browser without one", () => {
    for (const [name, within] of [["narrow", 6_000], ["lossy", 6_000]] as const) {
      test(`${name}: the small stream within ${within / 1000} s, and not before`, () => {
        const looks = samples(name, freezes);
        const { at, state } = until(on("large", looks[0].at), looks, "small");
        expect(at).not.toBeNull();
        expect(at! - recorded[name].from!).toBeGreaterThan(0);
        expect(at! - recorded[name].from!).toBeLessThanOrEqual(within);
        expect(state.weak).toBe(true);
      });
    }
    test("steady: stays large", () => {
      const looks = samples("steady", freezes);
      expect(until(on("large", looks[0].at), looks, "small")).toMatchObject({ at: null, state: { weak: false } });
    });
    test("the small stream suffering from a try stops the try", () => {
      let small = freshMeter(0);
      const began = recorded.smallDuringTry.from!;
      let stoppedAt = 0;
      for (const sample of samples("smallDuringTry", freezes)) {
        small = measure(small, sample);
        if (!stoppedAt && sample.at > began && judgeTry(freshMeter(began), small, 0) === "give-up") stoppedAt = sample.at;
        if (sample.at <= began) expect(judgeTry(freshMeter(began), small, 0)).toBe("wait");
      }
      expect(stoppedAt - began).toBeLessThan(3_000);
    });
  });
}

test("a picture that keeps freezing with no packet lost is weak too", () => {
  const looks = samples("stutter");
  const { at } = until(on("large", looks[0].at), looks, "small");
  expect(at! - recorded.stutter.from!).toBeLessThanOrEqual(8_000);
});

test.describe("what counts as weak", () => {
  const meterOf = (looks: VideoSample[]) => looks.reduce(measure, freshMeter(looks[0].at));
  test("a camera that sends few frames, or changes to fewer at night, is not", () => {
    expect(isWeak(meterOf(good(0, 40, 1)))).toBe(false);
    expect(isWeak(meterOf(good(0, 40, 5)))).toBe(false);
    const day = good(0, 30, 25);
    const night = good(0, 30, 12).map((s) => ({ ...s, at: s.at + 30_000, received: s.received + 18_000, decoded: s.decoded + 29 * 25 }));
    expect(isWeak(meterOf([...day, ...night]))).toBe(false);
  });
  test("one short hitch is not, nor a count that starts over", () => {
    const looks = good(0, 20);
    looks[12].decoded = looks[11].decoded;
    expect(isWeak(meterOf(looks))).toBe(false);
    const again = [...good(0, 10), ...good(10_000, 10)];
    expect(isWeak(meterOf(again))).toBe(false);
  });
  test("a connection that never brings a first picture is", () => {
    const nothing = Array.from({ length: 9 }, (_, i) => ({ at: i * 1000, received: i * 90, lost: 0, decoded: 0, freezes: null }));
    expect(isWeak(meterOf(nothing.slice(0, 5)))).toBe(false);
    expect(isWeak(meterOf(nothing))).toBe(true);
  });
  test("the numbers come from the video's entry, in Chromium's old name for it too", () => {
    const video = { type: "inbound-rtp", kind: "video", packetsReceived: 9, packetsLost: 1, framesDecoded: 4 };
    const audio = { type: "inbound-rtp", kind: "audio", packetsReceived: 700 };
    expect(videoSample([audio, video], 5)).toEqual({ at: 5, received: 9, lost: 1, decoded: 4, freezes: null });
    expect(videoSample([{ ...video, kind: undefined, mediaType: "video", freezeCount: 2 }], 5)?.freezes).toBe(2);
    expect(videoSample([audio], 5)).toBeNull();
  });
});

test.describe("back to the large stream", () => {
  test("after a quiet minute, and a longer one after each try that fails", () => {
    let state = on("small");
    let now = 0;
    for (const minutes of [1, 2, 4, 8, 16, 30, 30]) {
      expect(wantedStream(state, now + minutes * 60_000 - 1), `${minutes} min`).toBe("small");
      now += minutes * 60_000;
      expect(wantedStream(state, now), `${minutes} min`).toBe("large");
      state = nextQuality(state, { type: "missed", stream: "large", at: now });
    }
  });
  test("a bad look starts the minute again", () => {
    let state = on("small");
    for (const sample of good(0, 50, 15)) state = look(state, sample);
    state = look(state, { at: 50_000, received: 50 * 600, lost: 300, decoded: 50 * 15, freezes: 0 });
    expect(wantedStream(state, 60_000)).toBe("small");
    expect(wantedStream(state, 110_000)).toBe("large");
  });
  test("one that came up and did not last ten minutes counts as failed; one that did does not", () => {
    const back = (seconds: number) => {
      let state = nextQuality(on("small"), { type: "shown", stream: "large", at: 60_000, picture: true });
      for (const sample of good(60_000, seconds)) state = look(state, sample);
      return nextQuality(state, { type: "shown", stream: "small", at: 60_000 + seconds * 1000, picture: true }).largeTries;
    };
    expect([back(120), back(601)]).toEqual([1, 0]);
  });
  test("never back and forth: a connection that carries the large one for half a minute at a time", () => {
    let state = on("large");
    let now = 0;
    const changes: number[] = [];
    // Two hours, one look a second. The large stream fails 30 s after each time it comes up.
    for (; now < 2 * 3_600_000; now += 1000) {
      const upFor = now - state.shownAt;
      const bad = state.shown === "large" && upFor > 30_000;
      const last = state.meter.last;
      state = look(state, { at: now, received: (last?.received ?? 0) + 600, lost: (last?.lost ?? 0) + (bad ? 200 : 0), decoded: (last?.decoded ?? 0) + (bad ? 0 : 25), freezes: null });
      const wanted = wantedStream(state, now)!;
      if (wanted !== state.shown) {
        changes.push(now);
        state = nextQuality(state, { type: "shown", stream: wanted, at: now, picture: true });
      }
    }
    expect(changes.length).toBeLessThanOrEqual(15);
    // Longer apart each time, until every half hour.
    expect(changes.at(-1)! - changes.at(-3)!).toBeGreaterThanOrEqual(QUALITY.quietMaxMs);
  });
  test("it is shown once it looked good for a while, and dropped when it does not", () => {
    const small = freshMeter(0);
    let large = freshMeter(0);
    const verdicts = good(0, 8).map((sample) => judgeTry((large = measure(large, sample)), small, 0));
    expect(verdicts.indexOf("show")).toBe(QUALITY.goodBeforeUp);
    let lossy = freshMeter(0);
    const lost = good(0, 8).map((s, i) => ({ ...s, lost: i * 300 }));
    expect(lost.map((sample) => judgeTry((lossy = measure(lossy, sample)), small, 0)).indexOf("give-up")).toBe(2);
  });
});

test.describe("choices and what does not come", () => {
  test("the first connection leaves it to the server, High and Low do not", () => {
    expect((["auto", "high", "low"] as const).map((c) => requestedQuality(startQuality(c, 0)))).toEqual(["auto", "high", "low"]);
  });
  test("High stays large however bad it gets; Low goes small at once", () => {
    let high = on("large", 0, "high");
    for (const sample of samples("narrow")) high = look(high, sample);
    expect(wantedStream(high, 99_999)).toBe("large");
    expect(wantedStream(nextQuality(high, { type: "choose", choice: "low", at: 100_000 }), 100_000)).toBe("small");
  });
  test("from Low back to Automatic the large stream is tried at once", () => {
    expect(wantedStream(nextQuality(on("small", 0, "low"), { type: "choose", choice: "auto", at: 5_000 }), 5_000)).toBe("large");
  });
  test("a small stream that does not come leaves the large one, and is tried again later and later", () => {
    let state = on("large", 0, "low");
    for (const wait of [60_000, 120_000]) {
      const at = state.smallAgainAt;
      state = nextQuality(state, { type: "missed", stream: "small", at });
      expect([wantedStream(state, at + wait - 1), requestedQuality(state), wantedStream(state, at + wait)]).toEqual(["large", "high", "small"]);
    }
    expect(nextQuality(state, { type: "shown", stream: "small", at: 999_999, picture: true }).smallTries).toBe(0);
  });
  test("a connection that ran and is lost opens as it was; one that never got going opens as the other", () => {
    const lost = (at: number) => requestedQuality(nextQuality({ ...on("large", 10_000), awakeAt: 0 }, { type: "lost", stream: "large", at }));
    expect([lost(45_000), lost(15_000)]).toEqual(["high", "low"]);
    const small = nextQuality(on("small", 10_000), { type: "lost", stream: "small", at: 15_000 });
    expect(requestedQuality(small)).toBe("high");
    // One that ran and does not come back is not asked for for ever, whatever the choice.
    for (const choice of ["auto", "low", "high"] as const) {
      for (const [ran, other] of [["small", "high"], ["large", "low"]] as const) {
        const own = ran === "small" ? "low" : "high";
        const once = nextQuality({ ...on(ran, 0, choice), awakeAt: -9_000 }, { type: "lost", stream: ran, at: 60_000 });
        expect(requestedQuality(once), `${choice}, ${ran} once`).toBe(own);
        const twice = nextQuality(once, { type: "lost", stream: ran, at: 64_000 });
        expect(requestedQuality(twice), `${choice}, ${ran} twice`).toBe(other);
        // The other one does not come either: turn about, until one does.
        const thrice = nextQuality(twice, { type: "lost", stream: ran === "small" ? "large" : "small", at: 72_000 });
        expect(requestedQuality(thrice), `${choice}, ${ran} and the other`).toBe(own);
      }
    }
    // The page was away: that is nobody's fault.
    const away = nextQuality(on("large", 10_000), { type: "awake", at: 15_000 });
    expect(requestedQuality(nextQuality(away, { type: "lost", stream: "large", at: 15_001 }))).toBe("high");
  });
  test("the one that did not come back waits like any other that was missed; an outage of both counts for nothing", () => {
    const lose = (state: QualityState, streams: CameraStream[]) =>
      streams.reduce((s, stream, i) => nextQuality(s, { type: "lost", stream, at: 60_000 + i * 4_000 }), { ...state, awakeAt: -9_000 });
    const low = nextQuality(lose(on("small", 0, "low"), ["small", "small"]), { type: "shown", stream: "large", at: 70_000 });
    expect([low.smallTries, wantedStream(low, 129_999), wantedStream(low, 130_000)]).toEqual([1, "large", "small"]);
    // The camera was off for a while: the large one is back, or is tried after the usual minute.
    const off: CameraStream[] = ["large", "large", "small", "large", "small", "large", "small"];
    const back = nextQuality(lose(on("large"), off), { type: "shown", stream: "large", at: 100_000 });
    expect([back.largeTries, back.smallTries, back.weak, wantedStream(back, 100_000)]).toEqual([0, 0, false, "large"]);
    const small = nextQuality(lose(on("large"), off.slice(0, 6)), { type: "shown", stream: "small", at: 100_000 });
    expect([small.weak, wantedStream(small, 159_999), wantedStream(small, 160_000)]).toEqual([false, "small", "large"]);
  });
  test("High with a large stream that does not come: the small one stays, and the tries get rarer", () => {
    let state = nextQuality(on("small"), { type: "choose", choice: "high", at: 1_000 });
    let at = 1_000;
    for (const wait of [2_000, 4_000, 8_000, 15_000, 30_000, 30_000]) {
      expect(wantedStream(state, at)).toBe("large");
      state = nextQuality(state, { type: "missed", stream: "large", at });
      expect([wantedStream(state, at + wait - 1), requestedQuality(state)], `${wait} ms`).toEqual(["small", "low"]);
      at += wait;
    }
    // Chosen again, or once it came, there is no wait.
    const auto = nextQuality(state, { type: "choose", choice: "auto", at });
    expect(wantedStream(nextQuality(auto, { type: "choose", choice: "high", at }), at)).toBe("large");
    const came = nextQuality(state, { type: "shown", stream: "large", at, picture: true });
    expect(wantedStream(came, at)).toBe("large");
    // Up for half a minute, it starts over with the short waits.
    expect(nextQuality(came, { type: "lost", stream: "large", at: at + QUALITY.ranMs }).largeTries).toBe(0);
  });
  test("High with a large stream that comes and stalls each time: the tries get rarer too", () => {
    let state = nextQuality({ ...on("small"), awakeAt: -9_000 }, { type: "choose", choice: "high", at: 1_000 });
    let at = 1_000;
    for (const wait of [2_000, 4_000, 8_000, 15_000, 30_000, 30_000]) {
      expect(wantedStream(state, at)).toBe("large");
      state = nextQuality(state, { type: "shown", stream: "large", at, picture: true });
      state = nextQuality(state, { type: "lost", stream: "large", at: at + 9_500 });
      expect(requestedQuality(state)).toBe("low");
      at += 13_500;
      state = nextQuality(state, { type: "shown", stream: "small", at });
      expect([wantedStream(state, at + wait - 1), wantedStream(state, at + wait)], `${wait} ms`).toEqual(["small", "large"]);
      at += wait;
    }
  });
  test("a small stream that had its picture is asked for once more after a short drop, not twice", () => {
    for (const choice of ["auto", "low"] as const) {
      let state = nextQuality({ ...on("large", 0, choice), weak: true, awakeAt: -9_000 }, { type: "shown", stream: "small", at: 6_000, picture: true });
      state = nextQuality(state, { type: "lost", stream: "small", at: 18_000 });
      expect(requestedQuality(state), choice).toBe("low");
      // Its picture seen by looking at the connection counts the same.
      state = nextQuality(state, { type: "shown", stream: "small", at: 20_000 });
      for (const sample of good(20_000, 5)) state = look(state, sample);
      expect(requestedQuality(nextQuality(state, { type: "lost", stream: "small", at: 32_000 })), choice).toBe("high");
      // One that ran for a while in between has its second chance again.
      const ran = nextQuality(state, { type: "lost", stream: "small", at: 60_000 });
      const back = nextQuality(ran, { type: "shown", stream: "small", at: 62_000, picture: true });
      expect(requestedQuality(nextQuality(back, { type: "lost", stream: "small", at: 70_000 })), choice).toBe("low");
    }
  });
  test("coming back to the page starts the measuring afresh", () => {
    let state = on("large", 0);
    for (const sample of samples("narrow")) state = look(state, sample);
    expect(isWeak(state.meter)).toBe(true);
    state = nextQuality(state, { type: "awake", at: 900_000 });
    expect([isWeak(state.meter), wantedStream(state, 900_000)]).toEqual([false, "large"]);
    const small = nextQuality(on("small", 0), { type: "awake", at: 900_000 });
    expect([wantedStream(small, 900_000), wantedStream(small, 900_000 + quietNeeded(0))]).toEqual(["small", "large"]);
  });
});
