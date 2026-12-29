import { PART_BYTES } from "@/lib/backup/upload";

/**
 * Sends a backup archive to this server in parts (lib/backup/upload.ts), and
 * answers what the restore answered. A part that fails on the way is sent
 * again a few times, so a connection that drops for a moment does not start a
 * long upload over.
 */

const RETRY_WAITS_MS = [1_000, 3_000, 10_000, 30_000];

/**
 * What a proxy or a starting server answers in the restore's place. From 520
 * on they are Cloudflare's: 524 is its "the server took too long", which the
 * last part can meet while the family is being restored.
 */
const NOT_THE_RESTORE = [408, 429, 502, 503, 504, 520, 521, 522, 523, 524, 530];

export interface PartResponse {
  status: number;
  answer: string;
  /** The restore itself has answered; nothing more is to be sent. */
  finished: boolean;
}

export type SendPart = (url: string, part: Blob, onSent: (bytes: number) => void) => Promise<PartResponse>;

const sendWithXhr: SendPart = (url, part, onSent) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (ev) => onSent(Math.min(ev.loaded, part.size));
    xhr.onload = () =>
      resolve({ status: xhr.status, answer: xhr.responseText, finished: xhr.getResponseHeader("X-Restore-Finished") === "1" });
    xhr.onerror = () => reject(new Error("The connection broke off while the backup was uploading."));
    xhr.send(part);
  });

/** `onProgress` gets the share sent so far (0..1), then null while the server restores. */
export async function uploadArchive(
  file: Blob,
  onProgress: (sent: number | null) => void,
  send: SendPart = sendWithXhr,
  waits: readonly number[] = RETRY_WAITS_MS,
): Promise<{ status: number; answer: string }> {
  // Not randomUUID: a browser has it only over https.
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  let offset = 0;
  for (;;) {
    const part = file.slice(offset, offset + PART_BYTES);
    const end = offset + part.size;
    const url = `/api/import/archive/parts?upload=${id}&offset=${offset}&size=${file.size}`;
    let response: PartResponse | null = null;
    for (let attempt = 0; ; attempt++) {
      try {
        response = await send(url, part, (bytes) => onProgress(offset + bytes >= file.size ? null : (offset + bytes) / file.size));
        if (response.finished || !NOT_THE_RESTORE.includes(response.status)) break;
        if (attempt >= waits.length) break;
      } catch (err) {
        if (attempt >= waits.length) throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, waits[attempt]));
    }
    if (response.finished || response.status !== 200) return { status: response.status, answer: response.answer };
    offset = end;
    onProgress(offset / file.size);
  }
}
