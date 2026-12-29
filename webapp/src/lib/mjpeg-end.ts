/**
 * Says when an MJPEG stream has ended, in the one way a browser can hear.
 *
 * An <img> showing a multipart/x-mixed-replace stream fires no event when the
 * stream stops, whether the camera closed it, the line was cut or nothing
 * arrives any more: the last frame simply stays. So the camera proxy
 * (/api/cameras) puts one more picture at the end, a single transparent
 * pixel, and the camera viewer looks at the size of what it shows. No camera
 * sends a picture of one pixel.
 */

/** Nothing from the camera for this long, and the stream counts as ended. A camera that sends a still picture only when it changes is opened again, which shows the same picture. */
export const MJPEG_QUIET_MS = 60_000;

/** A transparent 1x1 GIF. */
const PIXEL = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

/** How the parts of this stream are told apart; null when it is not multipart. */
export function multipartDelimiter(contentType: string | null): string | null {
  if (!contentType || !/^\s*multipart\/x-mixed-replace\b/i.test(contentType)) return null;
  const boundary = /;\s*boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(contentType);
  const name = boundary?.[1] ?? boundary?.[2];
  if (!name) return null;
  // Some cameras name the boundary with its dashes; browsers take it as written then.
  return name.startsWith("--") ? name : `--${name}`;
}

/** The part with the single pixel, and the delimiter that makes a browser draw it. */
export function endPart(delimiter: string): Uint8Array<ArrayBuffer> {
  const head = `\r\n${delimiter}\r\nContent-Type: image/gif\r\nContent-Length: ${PIXEL.length}\r\n\r\n`;
  return new Uint8Array(Buffer.concat([Buffer.from(head, "latin1"), PIXEL, Buffer.from(`\r\n${delimiter}\r\n`, "latin1")]));
}

/** The camera's stream, unchanged, with the single pixel after it. A body that is not multipart is handed back as it is. */
export function withMjpegEnd(
  body: ReadableStream<Uint8Array> | null,
  contentType: string | null,
  quietMs: number = MJPEG_QUIET_MS,
): ReadableStream<Uint8Array> | null {
  const delimiter = multipartDelimiter(contentType);
  if (!body || !delimiter) return body;
  const reader = body.getReader();
  let gone = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const quiet = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), quietMs);
      });
      // A read that fails is the line being cut, or the viewer having left.
      const chunk = await Promise.race([reader.read().catch(() => null), quiet]);
      clearTimeout(timer);
      if (gone) return;
      if (chunk && !chunk.done) {
        controller.enqueue(chunk.value);
        return;
      }
      controller.enqueue(endPart(delimiter));
      controller.close();
      void reader.cancel().catch(() => {});
    },
    cancel(reason) {
      gone = true;
      return reader.cancel(reason);
    },
  });
}
