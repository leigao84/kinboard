import { cameraSource } from "@/lib/camera-source";
import { smallSource } from "@/lib/camera-small-stream";
import type { CameraStream } from "@/lib/camera-quality";
import { fetchSnapshot } from "@/lib/go2rtc";
import { jpegSize, type PictureSize } from "@/lib/jpeg-size";
import type { CameraConfig } from "@/types/home-assistant";

/** What a test of a camera's small stream found. Never an address, or anything go2rtc or the camera wrote. */
export type SmallStreamTest =
  /** A picture came, smaller than the large stream's (whose size is missing when that one did not answer). */
  | { outcome: "ok"; size: PictureSize; large: PictureSize | null; image: string }
  /** A picture came, but no smaller than the large one's. */
  | { outcome: "same"; size: PictureSize; large: PictureSize }
  | { outcome: "none" };

/** Both streams together. A camera sends its next whole picture within a few seconds, some only every ten. */
export const TEST_TIMEOUT_MS = 15_000;
/** The picture for the dialog, scaled down when the frame is heavier than this. */
const PREVIEW_BYTES = 150_000;
const PREVIEW_WIDTH = 320;

async function frame(source: string, signal: AbortSignal, width?: number): Promise<Uint8Array | null> {
  try {
    const response = await fetchSnapshot(source, signal, width);
    // go2rtc answers 200 with nothing in it when the camera does not reply.
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

export async function testSmallStream(camera: CameraConfig, signal: AbortSignal = AbortSignal.timeout(TEST_TIMEOUT_MS)): Promise<SmallStreamTest> {
  const pictureOf = async (stream: CameraStream) => {
    const bytes = await frame(cameraSource(camera, stream), signal);
    const size = bytes && jpegSize(bytes);
    return bytes && size ? { bytes, size } : null;
  };
  // The large one only for its size, and only where its address is one go2rtc dials or a named stream.
  const [small, large] = await Promise.all([pictureOf("small"), smallSource(camera.stream_url) ? pictureOf("large") : null]);
  if (!small) return { outcome: "none" };
  const pixels = ({ width, height }: PictureSize) => width * height;
  if (large && pixels(small.size) >= pixels(large.size)) return { outcome: "same", size: small.size, large: large.size };
  const scaled = small.bytes.length > PREVIEW_BYTES ? await frame(cameraSource(camera, "small"), signal, PREVIEW_WIDTH) : null;
  const image = scaled && jpegSize(scaled) ? scaled : small.bytes;
  return {
    outcome: "ok",
    size: small.size,
    large: large?.size ?? null,
    image: `data:image/jpeg;base64,${Buffer.from(image).toString("base64")}`,
  };
}
