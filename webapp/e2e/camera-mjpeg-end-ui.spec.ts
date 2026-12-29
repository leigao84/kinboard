import { expect, test, type Page } from "@playwright/test";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import type { ReadableStream as NodeStream } from "node:stream/web";
import { showsMjpegEnd } from "../src/lib/camera-live";
import { withMjpegEnd } from "../src/lib/mjpeg-end";

/**
 * An MJPEG stream that stops while it plays, in a real browser: the <img>
 * fires nothing for it, so the camera proxy ends the stream with a picture of
 * one pixel and the viewer looks at the size (lib/mjpeg-end.ts). Here a camera
 * on localhost closes the stream, cuts the line in mid-picture, or falls
 * silent; a second server passes it on the way /api/cameras does.
 */

// It needs a browser, not a stack: the job without one installs no browsers, and this puts it into those that do.
test.skip(!process.env.FAMILY_CODE, "needs a browser: runs in the jobs that have FAMILY_CODE");

const QUIET = 1_500;
type Kind = "closes" | "cut" | "silent" | "dashes" | "unwrapped";

async function servers(jpeg: Buffer) {
  const camera = http.createServer((req, res) => {
    const kind = req.url!.slice(1).split("?")[0] as Kind;
    // Some cameras name the boundary with its dashes.
    res.writeHead(200, { "content-type": `multipart/x-mixed-replace; boundary=${kind === "dashes" ? "--frame" : "frame"}` });
    const head = `\r\n--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`;
    let sent = 0;
    const timer = setInterval(() => {
      if (++sent <= 8) {
        res.write(head);
        res.write(jpeg);
        return;
      }
      clearInterval(timer);
      if (kind === "cut") {
        res.write(head);
        res.write(jpeg.subarray(0, 200));
        setTimeout(() => res.destroy(), 100);
      } else if (kind !== "silent") res.end();
    }, 100);
    req.on("close", () => clearInterval(timer));
  });
  await new Promise<void>((done) => camera.listen(0, "127.0.0.1", done));
  const proxy = http.createServer(async (req, res) => {
    if (req.url === "/") return void res.writeHead(200, { "content-type": "text/html" }).end("<img>");
    const up = await fetch(`http://127.0.0.1:${(camera.address() as AddressInfo).port}${req.url}`);
    const type = up.headers.get("content-type")!;
    res.writeHead(200, { "content-type": type });
    const body = req.url!.startsWith("/unwrapped") ? up.body : withMjpegEnd(up.body, type, QUIET);
    Readable.fromWeb(body as unknown as NodeStream).on("error", () => res.destroy()).pipe(res);
  });
  await new Promise<void>((done) => proxy.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}/`,
    stop: () => [camera, proxy].forEach((s) => (s.closeAllConnections(), s.close())),
  };
}

const size = (page: Page) => page.locator("img").evaluate((el) => ({ naturalWidth: (el as HTMLImageElement).naturalWidth, naturalHeight: (el as HTMLImageElement).naturalHeight }));

test("a stream that stops is seen by its last picture, however it stopped; without it nothing shows", async ({ page }) => {
  const jpeg = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 64;
      c.height = 48;
      c.getContext("2d")!.fillRect(0, 0, 64, 48);
      return c.toDataURL("image/jpeg").split(",")[1];
    }),
    "base64",
  );
  const s = await servers(jpeg);
  try {
    await page.goto(s.url);
    for (const kind of ["closes", "cut", "silent", "dashes"] satisfies Kind[]) {
      await page.locator("img").evaluate((el, src) => void ((el as HTMLImageElement).src = src), `/${kind}?${Date.now()}`);
      await expect.poll(async () => (await size(page)).naturalWidth, { message: `${kind}: plays` }).toBe(64);
      await expect.poll(async () => showsMjpegEnd(await size(page)), { message: `${kind}: over`, timeout: 10_000 }).toBe(true);
    }
    // The control: a stream that is closed looks like one that goes on.
    await page.locator("img").evaluate((el) => void ((el as HTMLImageElement).src = "/unwrapped"));
    await expect.poll(async () => (await size(page)).naturalWidth).toBe(64);
    await page.waitForTimeout(2_500);
    expect(showsMjpegEnd(await size(page))).toBe(false);
  } finally {
    s.stop();
  }
});
