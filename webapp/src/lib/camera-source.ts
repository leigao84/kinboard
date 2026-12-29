import { cameraLogin } from "@/lib/camera-login";
import type { CameraStream } from "@/lib/camera-quality";
import { namedStream, smallSource, smallStreamOf } from "@/lib/camera-small-stream";
import { withRtspCredentials } from "@/lib/go2rtc";
import type { CameraConfig } from "@/types/home-assistant";

/**
 * What go2rtc is asked to open for one of a camera's streams, with the login
 * in it. Server only: the result holds the camera's password.
 *
 * A camera without a small stream answers with the large one.
 */
export function cameraSource(camera: CameraConfig, stream: CameraStream): string {
  const small = stream === "small" ? smallSource(smallStreamOf(camera)) : null;
  if (small) return "name" in small ? small.name : withRtspCredentials(small.address, cameraLogin(camera, "small_stream"));
  return (
    (camera.stream_type === "webrtc" && namedStream(camera.stream_url)) ||
    withRtspCredentials(camera.stream_url, cameraLogin(camera, "stream"))
  );
}
