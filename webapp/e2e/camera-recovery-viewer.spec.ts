import { expect, test } from "@playwright/test";
import { act, createElement, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import en from "../messages/en.json";
import { iceServersFor } from "../src/lib/camera-stun";
import { useFamilyStore } from "../src/stores/family-store";
import { domRender, type DomRender } from "./helpers/dom-render";
import type { Family } from "../src/types/database";
import type { CameraConfig, CameraStreamType } from "../src/types/home-assistant";

/*
  A camera that is not RTSP gets its picture back by itself, too. An MJPEG
  image that failed or a WebRTC connection that dropped left a wall screen on
  the error card until somebody walked up and tapped Retry, and a WebRTC blip
  that healed on its own did the same. Refresh in fullscreen covered a working
  MJPEG picture with a spinner nothing took away.
*/

/** The few parts of a peer connection the viewer uses, driven by the test. */
class FakePeer {
  static all: FakePeer[] = [];
  iceConnectionState = "new";
  oniceconnectionstatechange: (() => void) | null = null;
  ontrack: unknown = null;
  constructor(readonly config?: unknown) {
    FakePeer.all.push(this);
  }
  close() {}
  addTransceiver() {}
  addEventListener() {}
  removeEventListener() {}
  /** Video bytes received so far. */
  bytes = 0;
  getStats = async () => new Map([["v", { type: "inbound-rtp", kind: "video", bytesReceived: this.bytes }]]);
  createOffer = async () => ({ type: "offer", sdp: "v=0" });
  setLocalDescription = async () => {};
  setRemoteDescription = async () => {};
  ice(state: string) {
    this.iceConnectionState = state;
    return act(async () => this.oniceconnectionstatechange?.());
  }
}

test("a STUN address a browser would throw on is left out", () => {
  for (const bad of ["", "  ", "https://x.example", "turn:x.example", "a b", "stun:x:99999", undefined, 5]) {
    expect(iceServersFor(bad), String(bad)).toEqual([]);
  }
  for (const good of ["stun:x.example:3478", "stuns:x.example", "stun:[2001:db8::1]:3478"]) {
    expect(iceServersFor(good)).toEqual([{ urls: good }]);
  }
});

test.describe("a camera comes back by itself", () => {
  let dom: DomRender;
  const realFetch = globalThis.fetch;
  const g = globalThis as { RTCPeerConnection?: unknown };
  const realPeer = g.RTCPeerConnection;
  const words = en.components.cameraViewer;

  let size: { w: number; h: number };

  test.beforeEach(() => {
    FakePeer.all = [];
    g.RTCPeerConnection = FakePeer;
    globalThis.fetch = (async () => new Response(JSON.stringify({ sdp: "v=0" }), { status: 200 })) as typeof fetch;
    useFamilyStore.setState({ family: { id: "fam-camera", name: "Test" } as Family });
  });
  /** Takes the camera and its page away; one left open would stay on the global object for the next spec. */
  async function unmount() {
    await dom.render(null);
    // Radix hands the focus back a task after the dialog is gone.
    await dom.wait(20);
    dom.close();
  }
  test.afterEach(async () => {
    await unmount();
    g.RTCPeerConnection = realPeer;
    globalThis.fetch = realFetch;
    useFamilyStore.setState({ family: null });
  });

  async function mount(stream_type: CameraStreamType, defaultFullscreen = false, extra: Partial<CameraConfig> = {}) {
    dom = await domRender();
    // jsdom loads no pictures: one that "loaded" is 640 px wide until a test says otherwise.
    size = { w: 640, h: 480 };
    for (const [name, get] of [["naturalWidth", () => size.w], ["naturalHeight", () => size.h]] as const) {
      Object.defineProperty(dom.window.HTMLImageElement.prototype, name, { configurable: true, get });
    }
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    const { CameraViewer } = require("../src/components/camera-viewer") as typeof import("../src/components/camera-viewer");
    const camera = { id: "cam", name: "Door", enabled: true, position: 0, stream_type, stream_url: "http://camera.invalid/x", ...extra } as CameraConfig;
    const intl = { locale: "en", messages: en, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>;
    await dom.render(createElement(NextIntlClientProvider, intl, createElement(CameraViewer, { camera, defaultFullscreen })));
    await dom.wait(20);
  }
  const fire = (el: Element, type: "load" | "error") => act(async () => void el.dispatchEvent(new dom.window.Event(type)));
  const card = () => dom.document.querySelector(".camera-failure");
  const picture = () => dom.document.querySelector<HTMLImageElement>('img[alt="Door"]');
  const probe = () => dom.document.querySelector<HTMLImageElement>("img[hidden]");
  const spinner = () => dom.document.querySelector(".animate-spin");
  const until = async (ready: () => boolean, ms = 6_000) => {
    for (let waited = 0; !ready() && waited < ms; waited += 50) await dom.wait(50);
  };

  test("live video asks no outside server for this device's address, unless the camera names one", async () => {
    for (const type of ["webrtc", "rtsp"] as const) {
      await mount(type);
      expect(FakePeer.all.at(-1)!.config).toEqual({ iceServers: [] });
      await unmount();
    }
    await mount("webrtc", false, { webrtc_config: { stun_server: "stun.example.com:3478" } });
    expect(FakePeer.all.at(-1)!.config).toEqual({ iceServers: [{ urls: "stun:stun.example.com:3478" }] });
  });

  test("MJPEG: a failed image is tried again behind the error card, and the picture returns", async () => {
    await mount("mjpeg");
    const first = picture()!.src;
    await fire(picture()!, "error");
    expect(card()?.textContent).toContain(words.errorStreamLoad);

    await until(() => probe() !== null);
    expect(probe(), "tried again after two seconds, nobody tapped").not.toBeNull();
    expect(probe()!.src).not.toBe(first);
    expect(card(), "the card stays while it is tried").not.toBeNull();

    // Still away: one more wait, one more try.
    const second = probe()!.src;
    await fire(probe()!, "error");
    expect(probe()).toBeNull();
    await until(() => probe() !== null);
    expect(probe()!.src).not.toBe(second);

    await fire(probe()!, "load");
    expect(card()).toBeNull();
    await fire(picture()!, "load");
    expect(spinner()).toBeNull();
  });

  test("MJPEG: Refresh in fullscreen opens the stream again, so its spinner can end", async () => {
    await mount("mjpeg", true);
    for (const img of dom.document.querySelectorAll('img[alt="Door"]')) await fire(img, "load");
    expect(spinner()).toBeNull();
    const before = picture()!.src;
    const refresh = Array.from(dom.document.querySelectorAll("button")).find((b) => b.textContent?.trim() === words.refresh)!;
    await act(async () => refresh.click());
    expect(picture()!.src, "a new address: a load event will come").not.toBe(before);
  });

  for (const [how, end] of [["the proxy's last picture", { w: 1, h: 1 }], ["a line cut in mid-picture", { w: 0, h: 0 }]] as const) {
    test(`MJPEG: a stream that stops while it plays is noticed by ${how}, and opened again`, async () => {
      await mount("mjpeg");
      await fire(picture()!, "load");
      await dom.wait(1_300);
      expect(card(), "a running picture is left alone").toBeNull();
      size = end;
      await until(() => card() !== null, 3_000);
      expect(card()?.textContent).toContain(words.errorConnectionLost);
      await until(() => probe() !== null);
      size = { w: 640, h: 480 };
      await fire(probe()!, "load");
      await fire(picture()!, "load");
      expect(card()).toBeNull();
      expect(spinner()).toBeNull();
    });
  }

  test("MJPEG: one that ran for a while is opened again at once, without the error card", async () => {
    await mount("mjpeg");
    await fire(picture()!, "load");
    const first = picture()!.src;
    const realNow = performance.now.bind(performance);
    performance.now = () => realNow() + 60_000;
    try {
      size = { w: 1, h: 1 };
      await until(() => picture()?.src !== first, 3_000);
      expect(card()).toBeNull();
      expect(picture()!.src).not.toBe(first);
    } finally {
      performance.now = realNow;
    }
  });

  test("WebRTC: a connection that stays up without any more video counts as lost, a running one does not", async () => {
    test.setTimeout(60_000);
    await mount("webrtc");
    const [first] = FakePeer.all;
    await first.ice("connected");
    const flowing = setInterval(() => (first.bytes += 1_000), 500);
    await dom.wait(10_500);
    expect(card(), "video is arriving").toBeNull();
    clearInterval(flowing);
    await until(() => card() !== null, 14_000);
    expect(card()?.textContent).toContain(words.errorConnectionLost);
    await until(() => FakePeer.all.length === 2);
    expect(FakePeer.all).toHaveLength(2);
  });

  test("WebRTC: a blip that heals shows no error; a lost connection is opened again by itself", async () => {
    await mount("webrtc");
    const [first] = FakePeer.all;
    await first.ice("connected");
    await first.ice("disconnected");
    expect(card(), "a disconnect often heals by itself").toBeNull();
    await first.ice("connected");
    await dom.wait(4_200);
    expect(FakePeer.all).toHaveLength(1);

    await first.ice("failed");
    expect(card()?.textContent).toContain(words.errorConnectionLost);
    await until(() => FakePeer.all.length === 2);
    expect(FakePeer.all).toHaveLength(2);
    expect(card(), "the card stays until the connection is up").not.toBeNull();
    await FakePeer.all[1].ice("connected");
    expect(card()).toBeNull();
    expect(dom.document.querySelector("video")).not.toBeNull();
  });

  test("back online: a failed camera is tried at once, a working one is left alone", async () => {
    await mount("webrtc");
    await FakePeer.all[0].ice("connected");
    await act(async () => void dom.window.dispatchEvent(new dom.window.Event("online")));
    expect(FakePeer.all).toHaveLength(1);
    await FakePeer.all[0].ice("failed");
    await act(async () => void dom.window.dispatchEvent(new dom.window.Event("online")));
    expect(FakePeer.all).toHaveLength(2);
  });
});
