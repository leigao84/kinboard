/**
 * A backup archive that arrives in parts.
 *
 * Node ends any request that takes longer than five minutes, proxies often
 * much earlier or at a size (nginx at 1 MB, Cloudflare at 100 MB), so a large
 * photo library could be backed up and never restored. The join page sends
 * the archive in small requests instead (upload-client.ts), and
 * /api/import/archive/parts puts them together here: the parts become the
 * body of one request to /api/import/archive's own handler, which reads it
 * as if it had arrived in one piece. Every check that handler makes applies
 * unchanged, a refusal answers the part that caused it, and no part is kept
 * beyond the moment it is read.
 *
 * A part can be sent again: one that already arrived is acknowledged and not
 * read twice, and the last one answers with the same result again. The
 * upload is known by a random id only its sender has.
 */

/** Small enough for a proxy left at its defaults. */
export const PART_BYTES = 1024 * 1024;
/** An upload nobody continues for this long is given up. */
export const IDLE_MS = 10 * 60_000;
/**
 * The slowest an upload may be on average, and how far it may fall behind
 * that. 64 KB/s is half a megabit, well under a slow home uplink; the half
 * hour covers a slow start and pauses. Only bytes that got the archive further
 * count, so neither repeated nor tiny parts keep an upload open: the whole of
 * it takes at most size / MIN_BYTES_PER_SECOND + SLACK_MS.
 */
export const MIN_BYTES_PER_SECOND = 64 * 1024;
export const SLACK_MS = 30 * 60_000;
/** How long a finished upload still answers a repeated last part. */
const KEEP_RESULT_MS = 5 * 60_000;

export interface UploadResult {
  status: number;
  body: string;
}

export type PartAnswer = { received: number } | { result: UploadResult } | { outOfOrder: number };

export interface UploadLimits {
  idleMs: number;
  minBytesPerSecond: number;
  slackMs: number;
}

export class ArchiveUpload {
  received = 0;
  readonly result: Promise<UploadResult>;
  private finished: UploadResult | null = null;
  private controller!: ReadableStreamDefaultController<Uint8Array>;
  /** Resolves the reader's pending pull; null while it is not asking for more. */
  private pulled: (() => void) | null = null;
  private asked: (() => void) | null = null;
  private cancelled = false;
  private last: Promise<unknown> = Promise.resolve();
  private limit: ReturnType<typeof setTimeout> | undefined;
  // Not Date.now: a clock set right during an upload must not end it.
  private readonly started = performance.now();
  private readonly limits: UploadLimits;

  constructor(
    readonly size: number,
    run: (body: ReadableStream<Uint8Array>) => Promise<UploadResult>,
    limits: Partial<UploadLimits> = {},
  ) {
    this.limits = { idleMs: IDLE_MS, minBytesPerSecond: MIN_BYTES_PER_SECOND, slackMs: SLACK_MS, ...limits };
    const body = new ReadableStream<Uint8Array>(
      {
        start: (c) => {
          this.controller = c;
        },
        pull: () =>
          new Promise<void>((resolve) => {
            this.pulled = resolve;
            this.asked?.();
          }),
        cancel: () => {
          this.cancelled = true;
          this.pulled = null;
        },
      },
      { highWaterMark: 0 },
    );
    this.gotOn();
    this.result = run(body)
      .catch((err): UploadResult => {
        console.error("import/archive/parts: failed:", err);
        return { status: 500, body: JSON.stringify({ error: "Restore failed" }) };
      })
      .then((result) => {
        clearTimeout(this.limit);
        this.finished = result;
        return result;
      });
  }

  /** One part. Parts are taken one after the other, whatever order requests end in. */
  part(offset: number, bytes: Uint8Array): Promise<PartAnswer> {
    const answer = this.last.then(() => this.take(offset, bytes));
    this.last = answer.catch(() => {});
    return answer;
  }

  private async take(offset: number, bytes: Uint8Array): Promise<PartAnswer> {
    if (this.finished) return { result: this.finished };
    if (offset + bytes.length > this.received) {
      if (offset !== this.received) return { outOfOrder: this.received };
      if (!(await this.deliver(bytes))) return { result: await this.result };
      this.received += bytes.length;
      this.gotOn();
      if (this.received === this.size) {
        if (await this.wanted()) this.end(() => this.controller.close());
      }
    }
    return this.received === this.size ? { result: await this.result } : { received: this.received };
  }

  /** False when the reader is done with the archive without having read all of it. */
  private async deliver(bytes: Uint8Array): Promise<boolean> {
    if (!(await this.wanted())) return false;
    this.end(() => this.controller.enqueue(bytes));
    return true;
  }

  /** Waits until the reader asks for more; false when it has finished instead. */
  private async wanted(): Promise<boolean> {
    if (this.cancelled) await this.result;
    else if (!this.pulled) await Promise.race([new Promise<void>((resolve) => (this.asked = resolve)), this.result]);
    this.asked = null;
    return !!this.pulled && !this.finished;
  }

  private end(act: () => void) {
    const resolve = this.pulled;
    this.pulled = null;
    act();
    resolve?.();
  }

  /** The upload is further than before: sets how long it may take to get further still. */
  private gotOn() {
    clearTimeout(this.limit);
    if (this.received === this.size) return;
    const { idleMs, minBytesPerSecond, slackMs } = this.limits;
    const due = this.started + slackMs + (this.received / minBytesPerSecond) * 1000;
    this.limit = setTimeout(() => {
      // The reader fails, and cleans up after itself as for a broken upload.
      this.end(() => this.controller.error(new Error("The upload of the backup stopped or was too slow")));
    }, Math.max(0, Math.min(idleMs, due - performance.now())));
    this.limit.unref?.();
  }
}

// Shared by every route's copy of this module.
const KEY = Symbol.for("tiedenwerk.backup.uploads");
const uploads = ((globalThis as Record<symbol, unknown>)[KEY] ??= new Map()) as Map<string, ArchiveUpload>;

export const findUpload = (id: string) => uploads.get(id);

export function keepUpload(id: string, upload: ArchiveUpload): void {
  uploads.set(id, upload);
  void upload.result.then(() => {
    // Refused before anything was read: asking again gets the same answer.
    if (upload.received === 0) return void uploads.delete(id);
    setTimeout(() => uploads.delete(id), KEEP_RESULT_MS).unref?.();
  });
}
