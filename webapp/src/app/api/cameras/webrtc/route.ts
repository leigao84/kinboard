import { NextRequest, NextResponse } from "next/server";
import { getMergedSetting } from "@/lib/integration-secrets";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { requireSession } from "@/lib/require-session";
import { clientAddress, isPublicAddress } from "@/lib/client-ip";
import { announceSource, webrtcUrl } from "@/lib/go2rtc";
import { cameraSource } from "@/lib/camera-source";
import { STREAM_NAME, smallStreamOf } from "@/lib/camera-small-stream";
import type { CameraStream } from "@/lib/camera-quality";
import { redactForLog, redactUrlCredentials } from "@/lib/redact-url";
import type { CameraSettings, CameraConfig } from "@/types/home-assistant";

/**
 * Look up one of the family's cameras. The family comes from the session, so
 * a caller cannot ask about somebody else's.
 */
async function loadCamera(familyId: string, cameraId: string): Promise<CameraConfig | null> {
  // Merged, for the same reason as /api/cameras: the RTSP password is a
  // registered secret and the raw settings row stops carrying it after the
  // first save.
  const settings = await getMergedSetting<CameraSettings>(familyId, SETTINGS_KEYS.cameras);
  if (!settings) return null;

  return settings.cameras?.find((c: CameraConfig) => c.id === cameraId) ?? null;
}

/**
 * Whether one of the family's cameras plays this named stream: a WebRTC
 * camera whose URL is this route with `src=<name>`, the documented way to
 * use a stream defined in go2rtc.yaml. A name no camera uses is not one the
 * household set up, so it is not asked for. `away` is the stream the same URL
 * names for a device outside the home (`&away=<name>`), if it names one.
 */
async function familyUsesStream(familyId: string, name: string, away: string | null = null): Promise<boolean> {
  const settings = await getMergedSetting<CameraSettings>(familyId, SETTINGS_KEYS.cameras);
  return (settings?.cameras ?? []).some((c: CameraConfig) => {
    if (c.stream_type !== "webrtc" || !c.enabled || typeof c.stream_url !== "string") return false;
    try {
      const url = new URL(c.stream_url, "http://localhost");
      return (
        url.pathname.replace(/\/+$/, "").endsWith("/api/cameras/webrtc") &&
        url.searchParams.get("src") === name &&
        (away === null || url.searchParams.get("away") === away)
      );
    } catch {
      return false;
    }
  });
}

// Proxy WebRTC signaling to go2rtc to avoid CORS issues.
//
// Two ways in. `camera_id` is the one the viewer uses: the camera's own URL is
// read from the family's settings here, on the server, so an RTSP camera can
// be played live without its credentials ever reaching the browser — and
// without this route becoming somewhere a caller can name an arbitrary host
// and have go2rtc dial it. `src` is the older form, naming a stream defined in
// go2rtc.yaml; it stays for installations already configured that way, and
// takes only a plain stream name that one of the family's WebRTC cameras uses.
//
// Both are behind a session. The `src` form used to be open on the argument
// that stream names are unguessable, which they are not — the names shipped in
// the example config are `hikvision` and `amcrest`.
//
// `quality` goes with `camera_id`, for a camera that has a small stream
// (lib/camera-small-stream.ts): `high`, `low`, or `auto` for the first
// connection, where the client's address is the only hint there is. The browser
// watches the connection from then on and asks for the one it wants, so a wrong
// hint (a VPN, a proxy that hides addresses) only costs a few seconds. The
// answer, also a failed one, says in `stream` which of the two it was.
export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const searchParams = request.nextUrl.searchParams;
  const cameraId = searchParams.get("camera_id");
  let src = searchParams.get("src");
  let stream: CameraStream | undefined;

  // Detect client location and use appropriate stream
  // The client's address the way every other route reads it: forwarded
  // headers only from a trusted proxy (lib/client-ip.ts). Unknown counts as
  // WAN, as it always did.
  const clientIP = clientAddress(request.headers) ?? "unknown";
  const isLAN = clientIP !== "unknown" && !isPublicAddress(clientIP);

  if (cameraId) {
    const camera = await loadCamera(auth.session.familyId, cameraId);

    if (!camera) {
      return NextResponse.json({ error: "Camera not found" }, { status: 404 });
    }
    if (!camera.enabled) {
      return NextResponse.json({ error: "Camera is disabled" }, { status: 403 });
    }

    const quality = searchParams.get("quality");
    if (quality !== null && quality !== "auto" && quality !== "high" && quality !== "low") {
      return NextResponse.json({ error: "quality must be auto, high or low" }, { status: 400 });
    }
    if (quality && smallStreamOf(camera) !== null) {
      stream = quality === "low" || (quality === "auto" && !isLAN) ? "small" : "large";
    }
    src = cameraSource(camera, stream ?? "large");
  } else if (!src) {
    return NextResponse.json(
      { error: "camera_id or src is required" },
      { status: 400 }
    );
  } else if (!STREAM_NAME.test(src) || !(await familyUsesStream(auth.session.familyId, src))) {
    // The older form names a stream, nothing else: a URL here would have
    // go2rtc connect wherever it points.
    return NextResponse.json({ error: "Unknown stream" }, { status: 400 });
  }

  // Away from home, the stream the camera's URL names for that, if it does
  // (usually the camera's smaller one). The older form only: with a camera_id
  // `quality` decides.
  const away = searchParams.get("away");
  if (
    !cameraId && !isLAN && away && STREAM_NAME.test(away) &&
    (await familyUsesStream(auth.session.familyId, src, away))
  ) {
    const originalSrc = src;
    src = away;
    console.log(`[WebRTC Proxy] WAN client (${clientIP}), switching ${redactUrlCredentials(originalSrc)} → ${redactUrlCredentials(src)}`);
  } else {
    console.log(
      `[WebRTC Proxy] ${isLAN ? "LAN" : "WAN"} client (${clientIP}), using ${cameraId ? `camera ${cameraId}${stream ? ` (${stream})` : ""}` : redactUrlCredentials(src)}`,
    );
  }

  try {
    const body = await request.json();

    // go2rtc URL — set via GO2RTC_URL env var. In the bundled compose
    // stack, this resolves to http://go2rtc:1984 over the internal
    // Docker network.
    const targetUrl = webrtcUrl(src);

    // Deliberately not logged: for a camera_id the src is an RTSP URL with
    // the camera's password in it.
    console.log("[WebRTC Proxy] POST → go2rtc");

    const signal = AbortSignal.timeout(10_000);
    const offer = () =>
      fetch(targetUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal,
      });
    let response = await offer();
    // An address go2rtc has not opened yet is unknown to it.
    if (response.status === 404 && stream && !STREAM_NAME.test(src)) {
      await announceSource(src, signal);
      response = await offer();
    }

    const responseText = await response.text();

    // go2rtc quotes the source it failed on, and for a camera_id that source
    // is an RTSP URL with a password in it — likewise a fetch error, whose
    // message carries the URL it was calling. Both go to the log with the
    // credentials taken out (lib/redact-url.ts); neither goes back to the
    // browser.
    if (!response.ok) {
      console.error(`[WebRTC Proxy] Error ${response.status}: ${redactUrlCredentials(responseText)}`);
      return NextResponse.json(
        { error: `Streaming bridge returned ${response.status}`, stream },
        { status: response.status }
      );
    }

    // Try to parse as JSON, go2rtc returns JSON for successful responses
    try {
      const answer = JSON.parse(responseText);
      return NextResponse.json(stream ? { ...answer, stream } : answer);
    } catch {
      // If not JSON, return the text as error
      console.error(`[WebRTC Proxy] Invalid JSON response: ${redactUrlCredentials(responseText)}`);
      return NextResponse.json(
        { error: "Invalid response from the streaming bridge", stream },
        { status: 500 }
      );
    }
  } catch (err) {
    console.error("[WebRTC Proxy] Error:", redactForLog(err));
    return NextResponse.json(
      { error: "Failed to connect to the streaming bridge", stream },
      { status: 500 }
    );
  }
}
