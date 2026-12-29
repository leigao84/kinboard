import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { iceServersFor } from "@/lib/camera-stun";
import type { CameraStream, QualityChoice } from "@/lib/camera-quality";
import { readQualityChoice, setQualityChoice, subscribeQualityChoice } from "@/lib/camera-quality-choice";
import { createStreamSwitch, type Candidate, type StreamSwitch, type SwitchHooks } from "@/lib/camera-switch";

/** What the viewer lends to the switch: its own connection and what to do with it. */
type ViewerHooks = Pick<SwitchHooks, "current" | "adopt" | "release" | "restart" | "hold">;

interface Options {
  /** The camera has a small stream and plays by itself. Without it nothing here runs. */
  enabled: boolean;
  /** Where offers for this camera go; the quality is added here. */
  signalingUrl: string | null;
  stunServer: string | undefined;
  viewer: ViewerHooks;
}

/** What the page shows of it (components/camera-quality.tsx). */
export interface QualityView {
  choice: QualityChoice;
  choose: (choice: QualityChoice) => void;
  /** The stream on screen; null before the first one. */
  shown: CameraStream | null;
  /** The small one is there because the connection is weak. */
  weak: boolean;
  /** The small stream did not come when it was last asked for. */
  smallMissing: boolean;
  /** The same for the large one, with High. */
  largeMissing: boolean;
}

/** How long a cover stays at most when the browser never says that the video painted: past the point where a frozen picture is given up (camera-live.ts). */
const UNCOVER_MS = 10_000;

const withQuality = (url: string, quality: QualityChoice) => `${url}&quality=${quality}`;

function openCandidate(url: string, stunServer: string | undefined): Candidate {
  const pc = new RTCPeerConnection({ iceServers: iceServersFor(stunServer) });
  let media: MediaStream | null = null;
  pc.ontrack = (event) => {
    if (event.streams[0]) media = event.streams[0];
  };
  pc.addTransceiver("video", { direction: "recvonly" });
  pc.addTransceiver("audio", { direction: "recvonly" });
  const offer = async () => {
    await pc.setLocalDescription(await pc.createOffer());
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "offer", sdp: pc.localDescription?.sdp }),
    });
    if (!response.ok) throw new Error(`Signaling failed: ${response.status}`);
    const answer = (await response.json()) as { sdp?: string; stream?: CameraStream };
    await pc.setRemoteDescription({ type: "answer", sdp: answer.sdp });
    return answer.stream ?? null;
  };
  return { pc, media: () => media, answered: offer() };
}

/**
 * Which of a camera's two streams its viewer shows, for a camera that has a
 * small one (lib/camera-switch.ts). For any other camera it does nothing: no
 * timer, no request, and its addresses stay as they are.
 */
export function useCameraQuality({ enabled, signalingUrl, stunServer, viewer }: Options) {
  const choice = useSyncExternalStore(subscribeQualityChoice, readQualityChoice, () => "auto" as const);
  const [view, setView] = useState<{ shown: CameraStream | null; weak: boolean; smallMissing: boolean; largeMissing: boolean }>({
    shown: null, weak: false, smallMissing: false, largeMissing: false,
  });
  // The still over the video while a connection changes: the last picture,
  // drawn here. Shown by hand, not by a render: it has to be there before the
  // video lets go of its picture in the same moment.
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const switchRef = useRef<StreamSwitch | null>(null);
  const viewerRef = useRef(viewer);
  useEffect(() => {
    viewerRef.current = viewer;
  }, [viewer]);

  useEffect(() => {
    if (!enabled || !signalingUrl) return;
    let uncovering: (() => void) | null = null;
    const control = createStreamSwitch(readQualityChoice(), {
      current: () => viewerRef.current.current(),
      open: (quality) => openCandidate(withQuality(signalingUrl, quality), stunServer),
      adopt: (pc, media) => viewerRef.current.adopt(pc, media),
      release: () => viewerRef.current.release(),
      restart: () => viewerRef.current.restart(),
      hold: () => viewerRef.current.hold(),
      cover() {
        uncovering?.();
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video?.videoWidth || !canvas) return;
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext("2d")?.drawImage(video, 0, 0);
        canvas.style.visibility = "visible";
      },
      uncover() {
        uncovering?.();
        const video = videoRef.current;
        let frame = 0;
        const stop = () => {
          clearTimeout(timer);
          video?.removeEventListener("loadeddata", done);
          if (frame) video?.cancelVideoFrameCallback(frame);
          uncovering = null;
        };
        const done = () => {
          stop();
          if (canvasRef.current) canvasRef.current.style.visibility = "";
        };
        const timer = setTimeout(done, UNCOVER_MS);
        if (typeof video?.requestVideoFrameCallback === "function") frame = video.requestVideoFrameCallback(done);
        else video?.addEventListener("loadeddata", done);
        uncovering = stop;
      },
      visible: () => document.visibilityState === "visible",
      changed: (state) => setView({ shown: state.shown, weak: state.weak, smallMissing: state.smallTries > 0, largeMissing: state.largeTries > 0 }),
      now: () => performance.now(),
    });
    switchRef.current = control;
    const seen = () => (document.visibilityState === "visible" ? control.awake() : control.asleep());
    const choose = () => control.choose(readQualityChoice());
    document.addEventListener("visibilitychange", seen);
    const unsubscribe = subscribeQualityChoice(choose);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      unsubscribe();
      control.dispose();
      // Stopping a change may have started it.
      uncovering?.();
      switchRef.current = null;
    };
  }, [enabled, signalingUrl, stunServer]);

  /** The address for the viewer's own next offer. */
  const offerUrl = useCallback((url: string) => {
    const control = switchRef.current;
    if (!control) return url;
    control.stop();
    return withQuality(url, control.request());
  }, []);
  const answered = useCallback((pc: RTCPeerConnection, stream: unknown) => {
    if (stream === "small" || stream === "large") switchRef.current?.answered(pc, stream);
  }, []);
  const lost = useCallback(() => switchRef.current?.lost(), []);

  const quality: QualityView = { choice, choose: setQualityChoice, ...view };
  return { quality, canvasRef, videoRef, offerUrl, answered, lost };
}
