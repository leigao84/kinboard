import { expect, test } from "@playwright/test";
import { endPart, multipartDelimiter, withMjpegEnd } from "../src/lib/mjpeg-end";

/** The camera proxy's last picture, byte by byte (lib/mjpeg-end.ts); what browsers make of it is in camera-mjpeg-end-ui.spec.ts. */

const TYPE = "multipart/x-mixed-replace; boundary=frame";
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");
const LAST = text(endPart("--frame"));

test("the delimiter is read from the content type, quoted or with its dashes", () => {
  expect(multipartDelimiter(TYPE)).toBe("--frame");
  expect(multipartDelimiter('multipart/x-mixed-replace;boundary="my frame"')).toBe("--my frame");
  expect(multipartDelimiter("multipart/x-mixed-replace; boundary=--frame")).toBe("--frame");
  for (const other of [null, "image/jpeg", "multipart/x-mixed-replace"]) expect(multipartDelimiter(other)).toBeNull();
});

test("the camera's bytes pass unchanged, and one more picture follows the end or a cut", async () => {
  for (const cut of [false, true]) {
    let n = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (n++ < 2) c.enqueue(Buffer.from(`part${n}`));
        else if (cut) c.error(new Error("terminated"));
        else c.close();
      },
    });
    expect(text(new Uint8Array(await new Response(withMjpegEnd(body, TYPE)).arrayBuffer()))).toBe(`part1part2${LAST}`);
  }
});

test("a camera that falls silent is let go of, and the stream ends", async () => {
  let released = false;
  const body = new ReadableStream<Uint8Array>({
    start: (c) => c.enqueue(Buffer.from("part1")),
    cancel: () => void (released = true),
  });
  expect(text(new Uint8Array(await new Response(withMjpegEnd(body, TYPE, 100)).arrayBuffer()))).toBe(`part1${LAST}`);
  expect(released).toBe(true);
});

test("a viewer that leaves closes the camera's stream; one that is not multipart is untouched", async () => {
  let released = false;
  const body = new ReadableStream<Uint8Array>({ cancel: () => void (released = true) });
  const reader = withMjpegEnd(body, TYPE)!.getReader();
  const read = reader.read();
  await reader.cancel();
  await read;
  expect(released).toBe(true);
  const plain = new ReadableStream<Uint8Array>();
  expect(withMjpegEnd(plain, "image/jpeg")).toBe(plain);
});
