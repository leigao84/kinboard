"use client";

import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { useTranslations } from "next-intl";
import {
  Video,
  VideoOff,
  Maximize2,
  RefreshCw,
  Loader2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useFamilyStore } from "@/stores/family-store";
import {
  createRtspRecovery,
  DISCONNECTED_GRACE_MS,
  FROZEN_CHECK_MS,
  inboundVideoBytes,
  MJPEG_CHECK_MS,
  NO_VIDEO_GRACE_MS,
  showsLivePill,
  showsMjpegEnd,
  STABLE_AFTER_MS,
  trackRtspLive,
  type RtspLiveTracker,
  type RtspRecovery,
} from "@/lib/camera-live";
import { iceServersFor } from "@/lib/camera-stun";
import { smallStreamOf } from "@/lib/camera-small-stream";
import { useCameraQuality } from "@/hooks/use-camera-quality";
import { CameraQualityMenu, LastPicture, WeakConnectionNote } from "@/components/camera-quality";
import type { CameraConfig } from "@/types/home-assistant";
import { pressable } from "@/lib/pressable";

interface CameraViewerProps {
  camera: CameraConfig;
  reportFailure?: (id: string, failed: boolean) => void;
  showControls?: boolean;
  autoPlay?: boolean;
  className?: string;
  /** Open the full-screen view: a notification that should land on this camera (#335). */
  defaultFullscreen?: boolean;
  /**
   * Only the full-screen view, no tile: a camera put on the screen from
   * outside rather than tapped (#335). Closing the view calls `onClose`.
   */
  fullscreenOnly?: boolean;
  onClose?: () => void;
}

// Static CSS scanline overlay — no animation (ARM-GPU + reduced-motion safe).
function ScanlineOverlay() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0"
      style={{
        backgroundImage:
          "repeating-linear-gradient(to bottom, rgba(255,255,255,0.04) 0px, rgba(255,255,255,0.04) 1px, transparent 1px, transparent 4px)",
      }}
    />
  );
}

// How wide a frame to ask go2rtc for, by where it is being drawn.
//
// A camera's own resolution used to come through untouched, which for a 4K
// camera is ~700 KB of JPEG every 5 seconds per tile, painted into a box a
// few hundred pixels wide. These are generous enough for a hi-dpi panel and
// still an order of magnitude less data — the same 4K camera returns ~44 KB
// at 640. The full-screen dialog is capped near 1024 CSS pixels, so 1600
// covers it on a 2x display.
//
// Only cameras go2rtc decodes for us are affected. One with its own snapshot
// URL is fetched from the camera at whatever size the camera sends.
const SNAPSHOT_WIDTH_TILE = 640;
const SNAPSHOT_WIDTH_FULLSCREEN = 1600;

// "LIVE" pill — red dot + label, shown only when a stream is actively rendering.
function LivePill({ label }: { label: string }) {
  return (
    <div className="absolute top-2 left-2 flex items-center gap-1.5 px-2 py-1 rounded-full bg-black/55 text-white text-3xs font-medium uppercase tracking-wider">
      <span className="size-1.5 rounded-full bg-red-500" />
      {label}
    </div>
  );
}

/** Which stream a refused offer was for, out of the proxy's answer. */
function streamIn(body: string): unknown {
  try {
    return (JSON.parse(body) as { stream?: unknown } | null)?.stream;
  } catch {
    return undefined;
  }
}

export function CameraViewer({
  camera,
  reportFailure,
  showControls = true,
  autoPlay = true,
  className = "",
  defaultFullscreen = false,
  fullscreenOnly = false,
  onClose,
}: CameraViewerProps) {
  const t = useTranslations("components.cameraViewer");
  const tMedia = useTranslations("homeAutomation.cards.mediaPlayer");
  const { family } = useFamilyStore();
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    reportFailure?.(camera.id, !!error);
  }, [reportFailure, camera.id, error]);
  const [fullscreenOpen, setFullscreenOpen] = useState(fullscreenOnly || defaultFullscreen);
  // The tile can mount before the page has read which camera to open: it
  // opens full screen in the render that is told to.
  const [askedFullscreen, setAskedFullscreen] = useState(defaultFullscreen);
  if (defaultFullscreen !== askedFullscreen) {
    setAskedFullscreen(defaultFullscreen);
    if (defaultFullscreen) setFullscreenOpen(true);
  }
  const [isMuted, setIsMuted] = useState(true);
  // An RTSP camera starts on the snapshot and upgrades to live video if the
  // WebRTC connection comes up. See `signalingUrl` below for why both.
  const [rtspLive, setRtspLive] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  // Every MJPEG <img> on the page: the tile's, and the fullscreen dialog's over it.
  const imgsRef = useRef(new Set<HTMLImageElement>());
  const setImgRef = useCallback((el: HTMLImageElement) => {
    const imgs = imgsRef.current;
    imgs.add(el);
    imgRef.current = el;
    return () => {
      imgs.delete(el);
      if (imgRef.current === el) imgRef.current = Array.from(imgs).at(-1) ?? null;
    };
  }, []);
  // When the MJPEG picture came up, to tell a stream that ran from one that ends at once.
  const mjpegSince = useRef(0);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  // The current RTSP attempt's LIVE tracking, so cleanup can stop its wait.
  const liveTrackerRef = useRef<RtspLiveTracker | null>(null);
  // Gets a camera's picture back by itself after a failed, lost or (RTSP) frozen
  // attempt (lib/camera-live.ts), so a wall display does not sit on the stills.
  const recoveryRef = useRef<RtspRecovery | null>(null);
  const restartRef = useRef<() => void>(() => {});
  // Whether there is a picture to leave alone when the page comes back.
  const showingRef = useRef(false);

  // The <video> showing now — the tile's, or the fullscreen dialog's — kept as
  // state too, because the frame watch below has to start over when it
  // changes, and a ref changing re-runs nothing. Opening fullscreen unmounts
  // the tile's and mounts the dialog's a render later.
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);

  const { stream_type, stream_url, snapshot_url, name, id: cameraId } = camera;
  // A second, smaller stream for a weak connection. Without one, everything below is as it was.
  const hasSmall = smallStreamOf(camera) !== null;
  // The scanline look is each camera's own choice, off unless ticked.
  const showScanlines = camera.scanlines === true;
  const stunServer = camera.webrtc_config?.stun_server;

  // Always proxy through the webapp's /api/cameras endpoint when we
  // have a family context. Two reasons:
  //   1. Camera URLs are typically on a private LAN (RTSP / MJPEG /
  //      HTTP boxes at 192.168.x.x or — for the demo overlay — a
  //      docker-internal hostname like `go2rtc:1984`). Either way,
  //      the browser can't reach those directly.
  //   2. Avoids leaking internal IPs / hostnames to the browser
  //      console + DNS.
  // Direct-URL fallback stays for the brief window before family
  // hydrates, so the page doesn't break — except where that fallback would
  // be an rtsp:// URL. The browser cannot open one, so it buys nothing, and
  // it would put the camera's password into the DOM to fail with. Null
  // instead, and the tile waits the moment out.
  const familyId = family?.id;
  const getStreamUrl = useCallback((
    type: "snapshot" | "stream" = "snapshot",
    width?: number,
  ) => {
    if (familyId) {
      return `/api/cameras?family_id=${familyId}&camera_id=${cameraId}&type=${type}`
        + (width ? `&w=${width}` : "")
        + `&t=${Date.now()}`;
    }
    const direct = type === "snapshot" ? (snapshot_url || stream_url) : stream_url;
    return /^rtsps?:\/\//i.test(direct ?? "") ? null : direct;
  }, [familyId, cameraId, snapshot_url, stream_url]);

  // The MJPEG stream URL, built once per mount (and per retry). The `t=`
  // stamp is what keeps the browser from reusing a finished response; taken
  // during render, every re-render of the tile — a parent's clock tick, a
  // loading flag — gave the <img> a new src, which opened one more endless
  // connection to the camera and dropped the last.
  const [streamAttempt, setStreamAttempt] = useState(0);
  // An MJPEG camera being tried again by itself: out of sight, with the error
  // card up until a picture comes, so a camera that stays away does not make
  // the page jump every half minute.
  const [probing, setProbing] = useState(false);
  const mjpegUrl = useMemo(
    () => getStreamUrl("stream"),
    // streamAttempt is the point: a retry wants a fresh connection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [getStreamUrl, streamAttempt],
  );

  // Where to send the SDP offer, or null for a camera that isn't played over
  // WebRTC at all.
  //
  // A `webrtc` camera points at whatever signalling server its owner
  // configured, and keeps doing so. An `rtsp` camera goes through our own
  // proxy, which looks the camera up by id and hands go2rtc the URL — so the
  // RTSP credentials stay on the server, and the browser never learns the
  // address of the camera. It needs the family loaded first, so this is null
  // for the moment before that hydrates and the effect re-runs when it does.
  //
  // RTSP does not switch to video and stay there: WebRTC needs ICE to
  // complete, which needs WEBRTC_LAN_IP set and UDP 8555 open, and plenty of
  // installations have neither. So the snapshot renders immediately and video
  // replaces it only once the connection is actually up — a camera that can't
  // do WebRTC still shows a picture rather than a black rectangle.
  //
  // A camera with a small stream goes through the proxy by id too, whichever
  // type it is: the server picks the address for the quality asked for.
  const signalingUrl = useMemo(() => {
    if (stream_type === "webrtc" && !hasSmall) return stream_url;
    if (stream_type !== "mjpeg" && family?.id) {
      return `/api/cameras/webrtc?camera_id=${encodeURIComponent(cameraId)}`;
    }
    return null;
  }, [stream_type, stream_url, hasSmall, family?.id, cameraId]);

  // Cleanup WebRTC connection
  const cleanupWebRTC = useCallback(() => {
    liveTrackerRef.current?.dispose();
    liveTrackerRef.current = null;
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
  }, []);

  // Follows a connection's state from here on. One that takes over from another
  // (use-camera-quality.ts) brings its picture along: `live`.
  const followConnection = useCallback((pc: RTCPeerConnection, live = false) => {
    const isFallbackCapable = stream_type === "rtsp";
    pc.oniceconnectionstatechange = () => {
      console.log("[WebRTC] ICE connection state:", pc.iceConnectionState);
      if (pc.iceConnectionState === "connected") {
        setIsLoading(false);
        if (!isFallbackCapable && pcRef.current === pc) {
          setError(null);
          recoveryRef.current?.live();
        }
      }
      // A lost attempt tries again by itself. An RTSP camera falls back to
      // the still meanwhile, which is trackRtspLive's call; a WebRTC camera
      // has none and says so.
      const lost = () => {
        cleanupWebRTC();
        recoveryRef.current?.failed();
        if (isFallbackCapable) return;
        setIsLoading(false);
        setError(t("errorConnectionLost"));
      };
      // `disconnected` often recovers on its own, so it gets a few seconds first.
      if (pcRef.current === pc) {
        if (pc.iceConnectionState === "failed" || pc.iceConnectionState === "closed") {
          lost();
        } else if (pc.iceConnectionState === "disconnected") {
          setTimeout(() => {
            if (pcRef.current === pc && pc.iceConnectionState === "disconnected") lost();
          }, DISCONNECTED_GRACE_MS);
        }
      }
    };

    // An RTSP tile goes live only through trackRtspLive, which listens to
    // the connection itself: when video is arriving, not when ICE is up. It
    // also puts the tile back on the still for this new attempt. Created
    // after the handlers above, so the stream is attached before it acts.
    liveTrackerRef.current = isFallbackCapable
      ? trackRtspLive(pc, {
          setLive: setRtspLive,
          isCurrent: () => pcRef.current === pc,
          giveUp: () => {
            console.log("[WebRTC] Connected, but no video arrived; keeping the snapshot");
            cleanupWebRTC();
            recoveryRef.current?.failed();
          },
        }, undefined, live)
      : null;
  }, [stream_type, cleanupWebRTC, t]);

  const viewer = useMemo(() => ({
    current: () => pcRef.current,
    adopt: (pc: RTCPeerConnection, media: MediaStream) => {
      cleanupWebRTC();
      pcRef.current = pc;
      streamRef.current = media;
      if (videoRef.current) videoRef.current.srcObject = media;
      followConnection(pc, true);
      // It plays: an attempt still waiting to replace the old connection is not needed.
      setIsLoading(false);
      setError(null);
      recoveryRef.current?.live();
    },
    release: cleanupWebRTC,
    restart: () => restartRef.current(),
    hold: () => recoveryRef.current?.frame(),
  }), [cleanupWebRTC, followConnection]);
  const { quality, canvasRef, offerUrl, answered, lost: qualityLost, videoRef: qualityVideoRef } =
    useCameraQuality({ enabled: hasSmall && autoPlay, signalingUrl, stunServer, viewer });

  // Callback ref to attach stream when video element mounts
  const setVideoRef = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    setVideoEl(el);
    qualityVideoRef.current = el;
    if (el && streamRef.current) {
      el.srcObject = streamRef.current;
    }
  }, [qualityVideoRef]);

  // Initialize WebRTC connection. `quiet`: a WebRTC camera tried again by
  // itself, which keeps its error card until the connection is up.
  const initWebRTC = useCallback(async (quiet = false) => {
    if (!signalingUrl) return;

    // An RTSP camera has no <video> element until the connection is up, so
    // "is it mounted yet" cannot be the precondition it used to be; the track
    // is parked in streamRef and attached by setVideoRef when it mounts.
    const isFallbackCapable = stream_type === "rtsp";
    let attempt: RTCPeerConnection | null = null;

    try {
      if (!quiet) {
        if (!isFallbackCapable) setIsLoading(true);
        setError(null);
      }
      cleanupWebRTC();

      const pc = new RTCPeerConnection({ iceServers: iceServersFor(stunServer) });
      pcRef.current = pc;
      attempt = pc;

      pc.ontrack = (event) => {
        if (event.streams[0]) {
          streamRef.current = event.streams[0];
          if (videoRef.current) {
            videoRef.current.srcObject = event.streams[0];
          }
        }
      };

      followConnection(pc);

      // Add transceivers for receiving media
      pc.addTransceiver("video", { direction: "recvonly" });
      pc.addTransceiver("audio", { direction: "recvonly" });

      // Create offer - no need to wait for ICE gathering, go2rtc provides candidates
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const offerSdp = offer.sdp;
      if (!offerSdp) {
        throw new Error("No SDP available");
      }

      const url = offerUrl(signalingUrl);
      console.log("[WebRTC] Sending offer to:", url);

      // Send offer to signaling server (go2rtc expects JSON format)
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "offer",
          sdp: offerSdp,
        }),
      });

      console.log("[WebRTC] Got response, status:", response.status);

      if (!response.ok) {
        const errorText = await response.text();
        console.error("[WebRTC] Signaling error:", errorText);
        if (hasSmall) answered(pc, streamIn(errorText));
        throw new Error(`Signaling failed: ${response.status}`);
      }

      const answer = await response.json();
      console.log("[WebRTC] Got answer, has SDP:", !!answer.sdp);

      if (hasSmall) answered(pc, answer.stream);
      if (answer.error) {
        throw new Error(answer.error);
      }

      await pc.setRemoteDescription({
        type: "answer",
        sdp: answer.sdp,
      });
      console.log("[WebRTC] Remote description set, waiting for ICE connection");
    } catch (err) {
      console.error("WebRTC error:", err);
      if (isFallbackCapable) {
        // Only for the attempt still current: one replaced or torn down meanwhile
        // has nobody left to try again for, and must not switch a newer, live
        // picture back to the stills.
        if (attempt && pcRef.current === attempt) {
          setRtspLive(false);
          cleanupWebRTC();
          recoveryRef.current?.failed();
        }
      } else if (!attempt || pcRef.current === attempt) {
        cleanupWebRTC();
        setError(err instanceof Error ? err.message : t("errorWebRTC"));
        setIsLoading(false);
        recoveryRef.current?.failed();
      }
    }
  }, [stream_type, signalingUrl, stunServer, hasSmall, offerUrl, answered, followConnection, cleanupWebRTC, t]);

  // Handle video loaded
  const handleVideoLoaded = () => {
    setIsLoading(false);
    setError(null);
  };

  // Handle image loaded
  const handleImageLoaded = () => {
    setIsLoading(false);
    setError(null);
    if (stream_type === "mjpeg") {
      mjpegSince.current = performance.now();
      recoveryRef.current?.live();
    }
  };

  // Handle errors
  const handleError = (message: string) => {
    setIsLoading(false);
    setError(message);
    // The still of an RTSP camera comes with its connection's own retries.
    if (stream_type !== "rtsp") recoveryRef.current?.failed();
  };

  const handleStreamError = () => handleError(t("errorStreamLoad"));
  const handleSnapshotError = () => handleError(t("errorSnapshotLoad"));

  // A <video> that fails on an RTSP camera drops back to the snapshot rather
  // than replacing a working picture with an error.
  const handleVideoError = () => {
    if (stream_type === "rtsp") {
      setRtspLive(false);
      // A <video> that gave up is a failed attempt like any other: try again.
      cleanupWebRTC();
      recoveryRef.current?.failed();
    } else {
      handleError(t("errorVideoLoad"));
    }
  };

  // Initialize stream based on type
  useEffect(() => {
    if (!autoPlay) return;

    // The stream is (re)opened here, and shows loading until its first frame
    // or an error arrives.
    if (signalingUrl) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- opens the WebRTC connection, an external system
      initWebRTC();
    }
    if (stream_type !== "webrtc") {
      setIsLoading(true);
      setError(null);
    }

    return () => {
      cleanupWebRTC();
    };
  }, [stream_type, signalingUrl, autoPlay, initWebRTC, cleanupWebRTC]);

  // Opens the stream afresh: an MJPEG camera by a new address for its image,
  // the others by a new connection.
  useEffect(() => {
    restartRef.current = () => {
      if (stream_type !== "mjpeg") {
        qualityLost();
        void initWebRTC(stream_type === "webrtc");
        return;
      }
      setProbing(true);
      setStreamAttempt((n) => n + 1);
    };
  }, [stream_type, initWebRTC, qualityLost]);

  // One recovery per mounted viewer of a camera that plays by itself.
  useEffect(() => {
    if (!autoPlay) return;
    const recovery = createRtspRecovery({
      start: () => restartRef.current(),
      drop: () => {
        setRtspLive(false);
        cleanupWebRTC();
        // An RTSP camera has its stills to go back to, a WebRTC camera has nothing.
        if (stream_type === "webrtc") {
          setIsLoading(false);
          setError(t("errorConnectionLost"));
        }
      },
    });
    recoveryRef.current = recovery;
    return () => {
      recovery.dispose();
      if (recoveryRef.current === recovery) recoveryRef.current = null;
    };
  }, [stream_type, autoPlay, cleanupWebRTC, t]);

  // While the picture is live, check every few seconds that it is still moving.
  // A hidden page paints nothing, so the check only runs on a visible one.
  useEffect(() => {
    if (!rtspLive) return;
    recoveryRef.current?.live();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") recoveryRef.current?.check();
    }, FROZEN_CHECK_MS);
    return () => clearInterval(timer);
  }, [rtspLive]);

  // A WebRTC camera's connection can stay up while the camera behind it is
  // gone. Counted by the video that arrives, not by painted frames: there is
  // no still to fall back to, so a picture merely out of sight must not count
  // as frozen. One that never brings any video gets a longer wait first.
  const webrtcUp = stream_type === "webrtc" && !isLoading && !error;
  useEffect(() => {
    if (!webrtcUp) return;
    let seen = 0;
    const since = performance.now();
    const timer = setInterval(async () => {
      const pc = pcRef.current;
      if (!pc || document.visibilityState !== "visible") return;
      const bytes = await pc.getStats().then(inboundVideoBytes, () => seen);
      if (pcRef.current !== pc) return;
      if (bytes !== seen) recoveryRef.current?.frame();
      seen = bytes;
      const none = seen === 0 && !videoRef.current?.videoWidth && performance.now() - since >= NO_VIDEO_GRACE_MS;
      if (seen > 0 || none) recoveryRef.current?.check();
    }, FROZEN_CHECK_MS);
    return () => clearInterval(timer);
  }, [webrtcUp]);

  // An MJPEG stream that ended while it played: the browser says nothing, so
  // the picture itself is looked at (lib/mjpeg-end.ts).
  const mjpegUp = stream_type === "mjpeg" && !isLoading && !error;
  useEffect(() => {
    if (!mjpegUp) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (!Array.from(imgsRef.current).some(showsMjpegEnd)) return;
      if (performance.now() - mjpegSince.current >= STABLE_AFTER_MS) {
        // It ran for a while: open it again at once. A camera that is away
        // answers with an error, and the retries go on from there.
        setIsLoading(true);
        setStreamAttempt((n) => n + 1);
      } else {
        setError(t("errorConnectionLost"));
        recoveryRef.current?.failed();
      }
    }, MJPEG_CHECK_MS);
    return () => clearInterval(timer);
  }, [mjpegUp, t]);

  // Each painted frame, from whichever <video> is showing (the tile, or the
  // fullscreen dialog's). `timeupdate` where frame callbacks are missing.
  useEffect(() => {
    if (!rtspLive) return;
    const video = videoEl;
    if (!video) return;
    const frame = () => recoveryRef.current?.frame();
    if (typeof video.requestVideoFrameCallback === "function") {
      let handle = 0;
      let stopped = false;
      const onFrame = () => {
        if (stopped) return;
        frame();
        handle = video.requestVideoFrameCallback(onFrame);
      };
      handle = video.requestVideoFrameCallback(onFrame);
      return () => {
        stopped = true;
        video.cancelVideoFrameCallback(handle);
      };
    }
    video.addEventListener("timeupdate", frame);
    return () => video.removeEventListener("timeupdate", frame);
  }, [rtspLive, videoEl]);

  // An RTSP camera on its stills is not showing what it could; the others are
  // unless they have failed (one still opening is left to finish).
  useEffect(() => {
    showingRef.current = stream_type === "rtsp" ? rtspLive : !error;
  }, [stream_type, rtspLive, error]);

  // Back on the page, or back online: try again at once rather than wait out the delay.
  useEffect(() => {
    if (!autoPlay) return;
    const wake = () => {
      if (document.visibilityState === "visible") recoveryRef.current?.wake(showingRef.current);
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [stream_type, autoPlay]);

  // True when a <video> element is carrying the picture, as opposed to the
  // polled still image.
  const showsLiveVideo = (stream_type === "webrtc" && !error) || rtspLive;


  // Render stream based on type
  // The error card's retry button, and Refresh in fullscreen. Declared here, not inside renderStream:
  // renderStream runs during render, and the compiler cannot tell that a
  // handler built in there only runs on a click.
  const retryStream = () => {
    recoveryRef.current?.reset();
    if (signalingUrl) {
      initWebRTC();
    }
    if (stream_type !== "webrtc") {
      setIsLoading(true);
      setError(null);
      setProbing(false);
      setStreamAttempt((n) => n + 1);
      // Force re-render of image
      if (imgRef.current) {
        const url = new URL(imgRef.current.src);
        url.searchParams.set("t", Date.now().toString());
        imgRef.current.src = url.toString();
      }
    }
  };

  /** Sound (while video plays) and Refresh; in the size of the quality button where that is beside them. */
  const viewButtons = (
    <>
      {showsLiveVideo && (
        <Button aria-label={isMuted ? tMedia("unmuteAria") : tMedia("muteAria")} aria-pressed={isMuted}
          variant="outline"
          size="sm"
          className={hasSmall ? "size-11 shrink-0 p-0 md:size-12" : undefined}
          onClick={() => setIsMuted(!isMuted)}
        >
          {isMuted ? (
            <VolumeX className="size-4" />
          ) : (
            <Volume2 className="size-4" />
          )}
        </Button>
      )}
      <Button
        variant="outline"
        size="sm"
        className={hasSmall ? "h-11 px-2.5 md:h-12 md:px-3" : undefined}
        onClick={retryStream}
      >
        <RefreshCw className={hasSmall ? "size-4" : "size-4 mr-2"} />
        {t("refresh")}
      </Button>
    </>
  );

  const renderStream = (isFullscreen = false) => {
    const containerClass = isFullscreen
      ? "size-full"
      : "w-full aspect-video";

    if (error) {
      return (
        <div className={`camera-failure flex flex-wrap items-center gap-3 bg-card p-4 text-foreground ${isFullscreen ? "size-full justify-center" : ""}`}>
          <VideoOff className="size-11 shrink-0 rounded-2xl bg-muted p-2.5 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="break-words font-medium">{name}</p>
            <p className="text-sm text-muted-foreground">{error}</p>
          </div>
          <Button variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal rounded-xl" onClick={(event) => {
            event.stopPropagation();
            retryStream();
          }}>
            <RefreshCw className="size-4 mr-2" />
            {t("retry")}
          </Button>
        </div>
      );
    }

    switch (stream_type) {
      case "webrtc":
        // For WebRTC, show placeholder - actual video is rendered separately
        return (
          <div className={`${containerClass} bg-black relative`}>
            {isLoading && (
              <div className="absolute inset-0 flex items-center justify-center">
                <Loader2 className="size-8 animate-spin text-white/50" />
              </div>
            )}
            {/* Placeholder shown when video is in fullscreen */}
            {!isFullscreen && fullscreenOpen && (
              <div className="absolute inset-0 flex items-center justify-center">
                <Video className="size-8 text-white/30" />
              </div>
            )}
            {showScanlines && !isFullscreen && <ScanlineOverlay />}
          </div>
        );

      case "mjpeg":
        return (
          <div className={`${containerClass} bg-black relative`}>
            {isLoading && (
              <div className="absolute inset-0 flex items-center justify-center">
                <Loader2 className="size-8 animate-spin text-white/50" />
              </div>
            )}
            <img
              ref={setImgRef}
              src={mjpegUrl ?? undefined}
              alt={name}
              className="size-full object-contain"
              onLoad={handleImageLoaded}
              onError={handleStreamError}
            />
            {showScanlines && !isFullscreen && <ScanlineOverlay />}
          </div>
        );

      case "rtsp":
        // The browser can't open rtsp:// — the frames come from go2rtc as
        // JPEGs through /api/cameras. Shown until (and unless) the WebRTC
        // connection above comes up with real video.
        return (
          <AutoRefreshSnapshot
            getUrl={() =>
              getStreamUrl(
                "snapshot",
                isFullscreen && !(hasSmall && quality.choice === "low") ? SNAPSHOT_WIDTH_FULLSCREEN : SNAPSHOT_WIDTH_TILE,
              )
            }
            alt={name}
            containerClass={containerClass}
            isFullscreen={isFullscreen}
            showScanlines={showScanlines}
            onLoad={handleImageLoaded}
            onError={handleSnapshotError}
          />
        );

      default:
        return null;
    }
  };

  return (
    <>
      {probing && error && (
        <img
          hidden
          alt=""
          src={mjpegUrl ?? undefined}
          onLoad={() => {
            // The picture itself opens its own stream now.
            setProbing(false);
            setIsLoading(true);
            setError(null);
          }}
          onError={() => {
            setProbing(false);
            recoveryRef.current?.failed();
          }}
        />
      )}
      {!fullscreenOnly && (
        <div
          className={`camera-preview rounded-2xl border bg-card overflow-hidden elev-sm transition-colors hover:border-primary/30 cursor-pointer group ${className}`}
          {...pressable(() => setFullscreenOpen(true))}
        >
          {/* Camera Preview */}
          <div className="relative">
            {showsLiveVideo ? (
              <div className="w-full aspect-video bg-black relative">
                {isLoading && (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <Loader2 className="size-8 animate-spin text-white/50" />
                  </div>
                )}
                {/* Video element - only rendered here when NOT fullscreen */}
                {!fullscreenOpen && (
                  <video
                    ref={setVideoRef}
                    autoPlay
                    playsInline
                    muted={isMuted}
                    className="size-full object-contain"
                    onLoadedData={handleVideoLoaded}
                    onError={handleVideoError}
                  />
                )}
                {/* Placeholder when fullscreen is open */}
                {fullscreenOpen && (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <Video className="size-8 text-white/30" />
                  </div>
                )}
                {hasSmall && !fullscreenOpen && <LastPicture canvasRef={canvasRef} />}
                {showScanlines && !fullscreenOpen && <ScanlineOverlay />}
              </div>
            ) : (
              renderStream(false)
            )}

            {/* LIVE pill — only when the picture is actually live; see showsLivePill */}
            {showsLivePill({ streamType: stream_type, rtspLive, isLoading, error }) && (
              <LivePill label={t("live")} />
            )}

            {/* Name overlay over the video */}
            {!error && (
              <div className="absolute bottom-0 inset-x-0 p-2 pt-6 bg-gradient-to-t from-black/60 to-transparent pointer-events-none">
                <span className="text-sm font-medium text-white truncate block">{name}</span>
              </div>
            )}

            {/* Fullscreen hint */}
            {showControls && !error && (
              <div className="absolute bottom-2 right-2 p-1.5 rounded-md bg-black/50 text-white can-hover:opacity-0 can-hover:group-hover:opacity-100 transition-opacity">
                <Maximize2 className="size-4" />
              </div>
            )}
          </div>

        </div>
      )}

      {/* Fullscreen Dialog */}
      <Dialog
        open={fullscreenOpen}
        onOpenChange={(open) => {
          setFullscreenOpen(open);
          if (!open) onClose?.();
        }}
      >
        <DialogContent
          // The close button in line with the buttons beside it, and clear of them.
          className={`sm:max-w-5xl max-h-[min(95vh,calc(100dvh-2rem-var(--safety-banner-offset,0px)))] p-0 ${hasSmall ? "md:[&>button:last-child]:top-4 md:[&>button:last-child]:size-12" : "[&>button:last-child]:right-1"}`}
        >
          {hasSmall ? (
            <DialogHeader className="p-4 pb-0 pr-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:pr-12">
                <div className="flex min-h-9 items-center gap-2 pr-12 sm:pr-0">
                  <Video className="size-5" />
                  <DialogTitle>{name}</DialogTitle>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {viewButtons}
                  <CameraQualityMenu quality={quality} />
                </div>
              </div>
            </DialogHeader>
          ) : (
            <DialogHeader className="p-4 pb-0 pr-12">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Video className="size-5" />
                  <DialogTitle>{name}</DialogTitle>
                </div>
                <div className="flex items-center gap-2">{viewButtons}</div>
              </div>
            </DialogHeader>
          )}

          <div className="p-4 pt-2">
            <div className="relative aspect-video bg-black rounded-lg overflow-hidden">
              {showsLiveVideo ? (
                <>
                  {isLoading && (
                    <div className="absolute inset-0 flex items-center justify-center z-10">
                      <Loader2 className="size-8 animate-spin text-white/50" />
                    </div>
                  )}
                  {/* Video element - rendered here when fullscreen IS open */}
                  <video
                    ref={setVideoRef}
                    autoPlay
                    playsInline
                    muted={isMuted}
                    className="size-full object-contain"
                    onLoadedData={handleVideoLoaded}
                    onError={handleVideoError}
                  />
                </>
              ) : (
                renderStream(true)
              )}
              {hasSmall && showsLiveVideo && <LastPicture canvasRef={canvasRef} />}
              {hasSmall && showsLiveVideo && <WeakConnectionNote quality={quality} />}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

// Auto-refreshing snapshot component
function AutoRefreshSnapshot({
  getUrl,
  alt,
  containerClass,
  isFullscreen,
  showScanlines,
  onLoad,
  onError,
}: {
  getUrl: () => string | null;
  alt: string;
  containerClass: string;
  isFullscreen: boolean;
  showScanlines: boolean;
  onLoad: () => void;
  onError: () => void;
}) {
  const t = useTranslations("components.cameraViewer");
  const [imageUrl, setImageUrl] = useState(getUrl());
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Re-read immediately as well as on the interval: getUrl changes identity
    // when the family hydrates, and until then it can have nothing to give.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- each address carries the time it was asked for (a fresh frame from the camera), which has no place in a render
    setImageUrl(getUrl());

    // Refresh rate: 2s in fullscreen, 5s in thumbnail
    const interval = isFullscreen ? 2000 : 5000;

    const timer = setInterval(() => {
      setImageUrl(getUrl());
    }, interval);

    return () => clearInterval(timer);
  }, [getUrl, isFullscreen]);

  return (
    <div className={`${containerClass} bg-black relative`}>
      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Loader2 className="size-8 animate-spin text-white/50" />
        </div>
      )}
      {/* No <img> at all rather than one with an empty src, which browsers
          treat as "reload this page's URL as an image" and report as a
          broken picture. */}
      {imageUrl && (
        <img
          src={imageUrl}
          alt={alt}
          className="size-full object-contain"
          onLoad={() => {
            setIsLoading(false);
            onLoad();
          }}
          onError={() => {
            setIsLoading(false);
            onError();
          }}
        />
      )}
      {showScanlines && !isFullscreen && <ScanlineOverlay />}
      {/* On a tile the camera's name has the lower edge; the LIVE pill is not there while still pictures are shown. */}
      <div className={`absolute ${isFullscreen ? "bottom-2" : "top-2"} left-2 px-2 py-1 rounded bg-black/70 text-white text-xs flex items-center gap-1`}>
        <RefreshCw className="size-3" />
        {t("autoRefresh")}
      </div>
    </div>
  );
}

// Grid component for multiple cameras
interface CameraGridProps {
  cameras: CameraConfig[];
  columns?: 1 | 2 | 3 | 4;
  /** The camera whose full-screen view opens on arrival, e.g. from a show_camera push (#335). */
  openCameraId?: string | null;
}

export function CameraGrid({ cameras, columns = 2, openCameraId = null }: CameraGridProps) {
  const t = useTranslations("components.cameraViewer");
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const [attempts, setAttempts] = useState<Record<string, number>>({});
  const reportFailure = useCallback((id: string, value: boolean) => {
    setFailed(previous => {
      if (previous.has(id) === value) return previous;
      const next = new Set(previous);
      if (value) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const retryFailed = () => {
    setAttempts(previous => {
      const next = { ...previous };
      for (const id of failed) next[id] = (previous[id] ?? 0) + 1;
      return next;
    });
  };
  const gridCols = {
    1: "grid-cols-1",
    2: "grid-cols-1 md:grid-cols-2",
    3: "grid-cols-1 md:grid-cols-2 lg:grid-cols-3",
    4: "grid-cols-1 md:grid-cols-2 lg:grid-cols-4",
  };

  if (cameras.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <Video className="size-12 text-muted-foreground/50 mb-4" />
        <h3 className="font-medium mb-2">{t("emptyTitle")}</h3>
        <p className="text-sm text-muted-foreground">
          {t("emptyDescription")}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {cameras.filter(c => failed.has(c.id)).length > 1 && (
        <Button variant="outline" className="h-auto min-h-11 max-w-full gap-2 whitespace-normal rounded-xl py-2" onClick={retryFailed}>
          <RefreshCw className="size-4" aria-hidden="true" />
          {t("retryAll")}
        </Button>
      )}
      <div className={`grid items-start ${gridCols[columns]} gap-4`}>
        {cameras.map((camera) => (
          <CameraViewer
            key={camera.id + ":" + (attempts[camera.id] ?? 0)}
            camera={camera}
            reportFailure={reportFailure}
            defaultFullscreen={!attempts[camera.id] && camera.id === openCameraId}
          />
        ))}
      </div>
    </div>
  );
}
