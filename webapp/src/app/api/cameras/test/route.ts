import { NextRequest, NextResponse } from "next/server";
import { newAddressProblem, passwordNeededAgain } from "@/lib/camera-login";
import { newSmallStreamProblem, smallStreamOf } from "@/lib/camera-small-stream";
import { testSmallStream } from "@/lib/camera-test";
import { getMergedSettingOrThrow, mergeSecrets, resolveSentinels, SECRET_SENTINEL } from "@/lib/integration-secrets";
import { hitLimit } from "@/lib/rate-limit";
import { requireSession } from "@/lib/require-session";
import { requireSettingsUnlock } from "@/lib/settings-pin";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import type { CameraConfig, CameraSettings } from "@/types/home-assistant";

/** What a test reads of the dialog's camera: its addresses and logins, nothing else. */
const TEXTS = ["stream_url", "small_stream_url", "snapshot_url"] as const;
const LOGINS = ["auth", "stream_auth", "small_stream_auth", "snapshot_auth"] as const;
const MAX_TEXT = 2_000;

function readCamera(given: unknown): Record<string, unknown> | null {
  if (typeof given !== "object" || given === null) return null;
  const camera = given as Record<string, unknown>;
  if (camera.stream_type !== "rtsp" && camera.stream_type !== "webrtc") return null;
  // A camera not saved yet has no id; nothing is stored for this one either.
  const out: Record<string, unknown> = { id: camera.id ?? "unsaved", stream_type: camera.stream_type };
  if (typeof out.id !== "string") return null;
  for (const name of TEXTS) {
    const value = camera[name];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string" || value.length > MAX_TEXT) return null;
    out[name] = value;
  }
  for (const name of LOGINS) {
    const login = camera[name];
    if (login === undefined || login === null) continue;
    const { username, password } = login as Record<string, unknown>;
    if ([username, password].some((v) => v !== undefined && (typeof v !== "string" || v.length > MAX_TEXT))) return null;
    out[name] = { username: username ?? "", ...(password === undefined ? {} : { password }) };
  }
  return out;
}

/**
 * Try a camera's small stream before it is saved: is there a picture, and is
 * it smaller than the large one's?
 *
 * The camera comes as the dialog would save it, stored passwords masked, and
 * goes through the same steps as a save (api/settings): the same addresses are
 * refused, and a stored password is only used for the host it was entered for.
 * Behind the settings PIN like saving is. The answer says what was found in
 * sizes and a small picture; no address, and no text of the camera or go2rtc.
 */
export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  const locked = await requireSettingsUnlock(auth.session);
  if (locked) return locked;
  const { familyId } = auth.session;
  if (hitLimit(`connection-test:${familyId}`, 20, 60_000).limited) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const body = (await request.json().catch(() => null)) as { camera?: unknown } | null;
  const camera = readCamera(body?.camera);
  if (!camera) return NextResponse.json({ error: "a camera with its addresses is required" }, { status: 400 });

  const key = SETTINGS_KEYS.cameras;
  let previous: CameraSettings | null;
  try {
    previous = await getMergedSettingOrThrow<CameraSettings>(familyId, key);
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
  if (camera.id !== "unsaved" && !previous?.cameras?.some((c) => c.id === camera.id)) {
    return NextResponse.json({ error: "Camera not found" }, { status: 404 });
  }

  const value = { cameras: [camera] };
  const refused = newAddressProblem(value, previous);
  if (refused) return NextResponse.json({ error: "address", problem: refused.problem }, { status: 400 });
  if (newSmallStreamProblem(value, previous) !== null) return NextResponse.json({ error: "address", problem: "small_stream" }, { status: 400 });
  if (passwordNeededAgain(value, previous, SECRET_SENTINEL) !== null) {
    return NextResponse.json({ error: "password_again" }, { status: 400 });
  }
  // The real passwords in place of the masks, and a login typed into an address moved out of it.
  const resolved = mergeSecrets(key, resolveSentinels(key, value, previous), null) as CameraSettings;
  const ready = resolved.cameras[0] as CameraConfig;
  if (smallStreamOf(ready) === null) return NextResponse.json({ error: "address", problem: "small_stream" }, { status: 400 });

  const result = await testSmallStream(ready);
  console.log(`[camera test] small stream: ${result.outcome}`);
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}
