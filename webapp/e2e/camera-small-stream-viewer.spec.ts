import { expect, test } from "@playwright/test";
import { act, createElement, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import en from "../messages/en.json";
import { useFamilyStore } from "../src/stores/family-store";
import { domRender, type DomRender } from "./helpers/dom-render";
import type { Family } from "../src/types/database";
import type { CameraConfig } from "../src/types/home-assistant";

/*
  The viewer of a camera with a small stream: which stream it asks for, that
  the picture on screen stays until the other one is there, and that a camera
  without a small stream asks for exactly what it did before.
*/

/** A peer connection the test feeds with numbers. */
class FakePeer {
  static all: FakePeer[] = [];
  static get open() {
    return FakePeer.all.filter((pc) => !pc.closed);
  }
  iceConnectionState = "new";
  localDescription: unknown = null;
  oniceconnectionstatechange: (() => void) | null = null;
  ontrack: ((event: unknown) => void) | null = null;
  closed = false;
  readonly began = performance.now();
  /** Frames a second it brings, and packets it loses. */
  fps = 25;
  lossy = false;
  /** Connected, but nothing comes. */
  silent = false;
  looks = 0;
  private listeners: Record<string, ((event: unknown) => void)[]> = {};
  constructor() {
    FakePeer.all.push(this);
  }
  close() {
    this.closed = true;
  }
  addTransceiver() {}
  addEventListener(type: string, listener: (event: unknown) => void) {
    (this.listeners[type] ??= []).push(listener);
  }
  removeEventListener() {}
  createOffer = async () => ({ type: "offer", sdp: "v=0" });
  setLocalDescription = async (d: unknown) => void (this.localDescription = d);
  setRemoteDescription = async () => {
    const event = { track: { kind: "video", muted: false }, streams: [{ of: this }] };
    this.ontrack?.(event);
    for (const listener of this.listeners.track ?? []) listener(event);
    this.iceConnectionState = "connected";
    this.oniceconnectionstatechange?.();
  };
  getStats = async () => {
    this.looks++;
    const seconds = (performance.now() - this.began) / 1000;
    const packets = this.silent ? 0 : Math.round(seconds * 600);
    return new Map([["v", { type: "inbound-rtp", kind: "video", bytesReceived: packets * 900, packetsReceived: packets, packetsLost: this.lossy ? packets : 0, framesDecoded: this.silent ? 0 : Math.round(seconds * this.fps) }]]);
  };
}

test.describe("a camera with a small stream", () => {
  let dom: DomRender;
  /** Every request, in order. */
  let asked: string[];
  let askedAt: number[];
  /** What the proxy says to an offer for "high", "low" or "auto". */
  let answer: (quality: string | null) => { status: number; stream?: string };
  const real = { fetch: globalThis.fetch, log: console.log, error: console.error };
  const g = globalThis as { RTCPeerConnection?: unknown };
  const realPeer = g.RTCPeerConnection;
  const words = en.components.cameraViewer;

  test.beforeEach(() => {
    FakePeer.all = [];
    asked = [];
    askedAt = [];
    answer = (quality) => ({ status: 200, stream: quality === "low" ? "small" : "large" });
    g.RTCPeerConnection = FakePeer;
    console.log = console.error = () => {};
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      asked.push(url);
      askedAt.push(performance.now());
      const { status, stream } = answer(new URL(url, "http://localhost").searchParams.get("quality"));
      return new Response(JSON.stringify(status === 200 ? { type: "answer", sdp: "v=0", stream } : { error: "no", stream }), { status });
    }) as typeof fetch;
    useFamilyStore.setState({ family: { id: "fam-camera", name: "Test" } as Family });
  });
  test.afterEach(async () => {
    await dom.render(null);
    await dom.wait(20);
    dom.close();
    g.RTCPeerConnection = realPeer;
    globalThis.fetch = real.fetch;
    Object.assign(console, { log: real.log, error: real.error });
    useFamilyStore.setState({ family: null });
  });

  async function mount(extra: Partial<CameraConfig>, stored?: string) {
    dom = await domRender();
    dom.window.localStorage.clear();
    if (stored) dom.window.localStorage.setItem("tiedenwerk.camera-quality", stored);
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    const { CameraViewer } = require("../src/components/camera-viewer") as typeof import("../src/components/camera-viewer");
    const camera = { id: "cam", name: "Door", enabled: true, position: 0, stream_type: "rtsp", stream_url: "rtsp://cam.invalid/1", ...extra } as CameraConfig;
    const intl = { locale: "en", messages: en, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>;
    await dom.render(createElement(NextIntlClientProvider, intl, createElement(CameraViewer, { camera, defaultFullscreen: true })));
    await dom.wait(20);
  }
  const small = { small_stream_url: "rtsp://cam.invalid/2" };
  const until = async (ready: () => boolean, ms = 12_000) => {
    for (let waited = 0; !ready() && waited < ms; waited += 50) await dom.wait(50);
  };
  const qualityButton = () => dom.document.querySelector(`button[aria-label^="${words.quality}"]`);
  /** Whose picture the <video> on screen shows. */
  const onScreen = () => (dom.document.querySelector("video") as unknown as { srcObject?: { of: FakePeer } } | null)?.srcObject?.of;

  test("without one: the same single request as before, no button, and nothing measured", async () => {
    for (const [camera, url] of [
      [{}, "/api/cameras/webrtc?camera_id=cam"],
      [{ stream_type: "webrtc", stream_url: "/api/cameras/webrtc?src=yard" }, "/api/cameras/webrtc?src=yard"],
      [{ stream_type: "webrtc", stream_url: "http://other.invalid/api/webrtc?src=yard", small_stream_url: "yard_small" }, "http://other.invalid/api/webrtc?src=yard"],
    ] as const) {
      asked = [];
      FakePeer.all = [];
      await mount(camera as Partial<CameraConfig>, "low");
      const pc = FakePeer.all.at(-1)!;
      pc.lossy = true;
      const looks = pc.looks;
      await dom.wait(1_500);
      expect(asked, url).toEqual([url]);
      expect([qualityButton(), dom.document.querySelector("canvas")]).toEqual([null, null]);
      if (!("stream_type" in camera)) expect(pc.looks).toBe(looks);
      if (url !== "http://other.invalid/api/webrtc?src=yard") {
        await dom.render(null);
        await dom.wait(20);
        dom.close();
      }
    }
  });

  test("a weak connection brings the small stream, and the old picture stays until then", async () => {
    test.setTimeout(60_000);
    await mount(small);
    expect(asked).toEqual(["/api/cameras/webrtc?camera_id=cam&quality=auto"]);
    const [large] = FakePeer.all;
    await dom.wait(2_500);
    expect(FakePeer.all).toHaveLength(1);
    large.lossy = true;
    // The next connection has no picture at first.
    await until(() => FakePeer.all.length === 2);
    const second = FakePeer.all[1];
    second.fps = 0;
    expect(asked.at(-1)).toBe("/api/cameras/webrtc?camera_id=cam&quality=low");
    await dom.wait(1_000);
    expect(onScreen()).toBe(large);
    expect(large.closed, "still there while the new one has no picture").toBe(false);
    second.fps = 15;
    await until(() => onScreen() === second);
    expect(onScreen()).toBe(second);
    expect(large.closed).toBe(true);
    expect(dom.document.querySelector('[role="status"]')?.textContent).toContain(words.qualityWeakNote);
    expect(FakePeer.open).toHaveLength(1);
  });

  test("a small stream that does not come leaves the large picture alone", async () => {
    test.setTimeout(60_000);
    answer = (quality) => (quality === "low" ? { status: 500, stream: "small" } : { status: 200, stream: "large" });
    await mount(small, "low");
    expect(asked).toEqual(["/api/cameras/webrtc?camera_id=cam&quality=low"]);
    // It opens as the large one by itself, and is not asked for the small one again and again.
    await until(() => asked.length === 2);
    expect(asked[1]).toBe("/api/cameras/webrtc?camera_id=cam&quality=high");
    await until(() => onScreen() === FakePeer.all[1]);
    await dom.wait(3_000);
    expect(asked).toHaveLength(2);
    expect(onScreen()).toBe(FakePeer.all[1]);
  });

  test("nor does one that is answered but sends nothing", async () => {
    test.setTimeout(60_000);
    await mount(small);
    const [large] = FakePeer.all;
    const { setQualityChoice } = require("../src/lib/camera-quality-choice") as typeof import("../src/lib/camera-quality-choice");
    await act(async () => setQualityChoice("low"));
    await until(() => FakePeer.all.length === 2);
    const second = FakePeer.all[1];
    second.silent = true;
    await until(() => second.closed, 20_000);
    expect([second.closed, large.closed]).toEqual([true, false]);
    expect(onScreen()).toBe(large);
    expect(asked.map((url) => url.split("quality=")[1])).toEqual(["auto", "low"]);
  });

  /** The connection on screen ends, as when the camera or go2rtc closes it. */
  const drop = (pc: FakePeer) =>
    act(async () => {
      pc.iceConnectionState = "failed";
      pc.oniceconnectionstatechange?.();
    });
  const qualities = () => asked.map((url) => url.split("quality=")[1]);
  const choose = async (choice: "auto" | "high" | "low") => {
    const { setQualityChoice } = require("../src/lib/camera-quality-choice") as typeof import("../src/lib/camera-quality-choice");
    await act(async () => setQualityChoice(choice));
  };

  for (const [choice, ran] of [["auto", "low"], ["low", "low"], ["auto", "high"]] as const) {
    test(`${choice}: a ${ran === "low" ? "small" : "large"} stream that ran and then is gone gives way to the other`, async () => {
      test.setTimeout(90_000);
      const other = ran === "low" ? "high" : "low";
      const streamOf = (quality: string) => (quality === "low" ? "small" : "large");
      let gone = false;
      answer = (quality) => {
        const asks = quality === "auto" || quality === null ? ran : quality;
        return { status: gone && asks === ran ? 500 : 200, stream: streamOf(asks) };
      };
      await mount({ stream_type: "webrtc", stream_url: "/api/cameras/webrtc?src=yard&away=yard_small" }, choice);
      await dom.wait(31_500);
      expect(asked).toHaveLength(1);
      gone = true;
      await drop(FakePeer.all[0]);
      await until(() => asked.length === 3);
      await dom.wait(3_000);
      expect(qualities()).toEqual([choice, ran, other]);
      expect(FakePeer.open).toHaveLength(1);
      expect(onScreen()).toBe(FakePeer.all[2]);
    });
  }

  test("High with a large stream that is refused keeps the small picture, asks less and less often, and says so", async () => {
    test.setTimeout(90_000);
    answer = (quality) => (quality === "high" ? { status: 500, stream: "large" } : { status: 200, stream: "small" });
    await mount(small);
    const [first] = FakePeer.all;
    await dom.wait(1_500);
    await choose("high");
    await until(() => asked.length >= 5, 40_000);
    expect(qualities()).toEqual(["auto", "high", "high", "high", "high"]);
    // At once, then after 2, 4 and 8 seconds.
    const waits = askedAt.slice(2).map((at, i) => at - askedAt[i + 1]);
    for (const [i, least] of [2_000, 4_000, 8_000].entries()) expect(waits[i]).toBeGreaterThanOrEqual(least - 20);
    expect([onScreen(), first.closed]).toEqual([first, false]);
    await act(async () => void qualityButton()!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await until(() => dom.document.querySelector('[role="menu"]') !== null, 2_000);
    expect(dom.document.querySelector('[role="menu"]')?.textContent).toContain(words.qualityHighMissingHint);
    // It comes after all.
    answer = () => ({ status: 200, stream: "large" });
    await until(() => onScreen() !== first, 20_000);
    expect(first.closed).toBe(true);
  });

  test("High with a large stream that comes and drops each time tries it less and less often", async () => {
    test.setTimeout(120_000);
    await mount(small, "low");
    await dom.wait(1_500);
    await choose("high");
    for (let i = 0; i < 4; i++) {
      await until(() => qualities().filter((q) => q === "high").length === i + 1, 40_000);
      expect(qualities()).toEqual(["low", ...Array.from({ length: i }, () => ["high", "low"]).flat(), "high"]);
      const large = FakePeer.all.at(-1)!;
      await until(() => onScreen() === large);
      await dom.wait(500);
      await drop(large);
    }
    // How long the small picture was left alone each time: 2, 4 and 8 seconds.
    const left = [2, 4, 6].map((i) => askedAt[i + 1] - askedAt[i]);
    for (const [i, least] of [2_000, 4_000, 8_000].entries()) expect(left[i]).toBeGreaterThanOrEqual(least - 20);
  });

  for (const choice of ["auto", "low"] as const) {
    test(`${choice}: a short drop soon after the small stream came up asks for the small one again`, async () => {
      test.setTimeout(60_000);
      if (choice === "auto") answer = (quality) => ({ status: 200, stream: quality === "high" ? "large" : "small" });
      await mount(small, choice);
      await dom.wait(4_000);
      await drop(FakePeer.all[0]);
      await until(() => asked.length === 2);
      await dom.wait(3_000);
      expect(qualities()).toEqual([choice, "low"]);
      expect(onScreen()).toBe(FakePeer.all[1]);
    });
  }

  test("a large stream too much for the line gives the small one back that made room for it", async () => {
    test.setTimeout(60_000);
    answer = (quality) => ({ status: 200, stream: quality === "high" ? "large" : "small" });
    await mount(small);
    await dom.wait(1_500);
    await choose("high");
    await until(() => FakePeer.all.length === 2);
    // Packets, but never a whole picture.
    FakePeer.all[1].fps = 0;
    await until(() => asked.length === 3, 25_000);
    expect(qualities()).toEqual(["auto", "high", "low"]);
  });

  test("closed while a still stands in: nothing is left running", async () => {
    test.setTimeout(60_000);
    const timers = new Set<unknown>();
    const { setTimeout: set, clearTimeout: clear } = globalThis;
    await mount(small);
    await dom.wait(1_500);
    // The ten seconds a still stays at most (use-camera-quality.ts).
    globalThis.setTimeout = ((run: () => void, ms?: number) => {
      const id = set(run, ms);
      if (ms === 10_000) timers.add(id);
      return id;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id?: Parameters<typeof clear>[0]) => {
      timers.delete(id);
      clear(id);
    }) as typeof clearTimeout;
    try {
      await choose("low");
      await until(() => FakePeer.all.length === 2);
      FakePeer.all[1].fps = 0;
      // The old connection made room.
      await until(() => FakePeer.all[0].closed);
      expect([FakePeer.all[0].closed, FakePeer.all[1].closed]).toEqual([true, false]);
      await dom.render(null);
      expect(FakePeer.open).toHaveLength(0);
      expect(timers.size).toBe(0);
    } finally {
      Object.assign(globalThis, { setTimeout: set, clearTimeout: clear });
    }
  });

  test("a choice made elsewhere on the device counts at once; High is not measured", async () => {
    test.setTimeout(60_000);
    await mount(small, "high");
    expect(asked).toEqual(["/api/cameras/webrtc?camera_id=cam&quality=high"]);
    FakePeer.all[0].lossy = true;
    await dom.wait(5_000);
    expect(FakePeer.all[0].looks).toBe(0);
    expect(asked).toHaveLength(1);
    expect(qualityButton()?.textContent).toBe(words.qualityHigh);
    const { setQualityChoice } = require("../src/lib/camera-quality-choice") as typeof import("../src/lib/camera-quality-choice");
    await act(async () => setQualityChoice("low"));
    await until(() => onScreen() === FakePeer.all[1]);
    expect(asked.at(-1)).toBe("/api/cameras/webrtc?camera_id=cam&quality=low");
    expect(qualityButton()?.textContent).toBe(words.qualityLow);
    expect(dom.window.localStorage.getItem("tiedenwerk.camera-quality")).toBe("low");
  });

  test("a hidden page measures nothing and changes nothing", async () => {
    await mount(small);
    const [large] = FakePeer.all;
    await dom.wait(1_500);
    Object.defineProperty(dom.document, "visibilityState", { configurable: true, value: "hidden" });
    await act(async () => void dom.document.dispatchEvent(new dom.window.Event("visibilitychange")));
    large.lossy = true;
    const looks = large.looks;
    await dom.wait(5_000);
    expect(large.looks).toBe(looks);
    expect(asked).toHaveLength(1);
  });
});
