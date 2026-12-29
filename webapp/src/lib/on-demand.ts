import { isOfflineShoppingPath } from "@/lib/shell-paths";
import { hasUnsavedWork } from "@/lib/unsaved-work";
import {
  isChunkLoadError,
  noteStaleBundleRetry,
  recoverFromStaleBundle,
  staleBundleRetryDelayMs,
} from "@/lib/stale-bundle";

/**
 * Code the page fetches after it is usable, for the parts of the shell most
 * page views never show: the screensaver, a camera put on the wall, an
 * assistant's question, a device's detail sheet.
 *
 * `next/dynamic` is not enough for these. They sit in the root layout, where
 * a chunk that fails to load throws past every page's error boundary, and
 * React keeps the failure for as long as the page is open. A wall screen is
 * open for weeks, across updates that take its old chunks off the server and
 * nights without a network. So here a failure is never thrown, is tried
 * again, and ends in a reload only when the chunk is really gone:
 *
 * - `preload()` brings the code in while nobody waits for it. Once it is in
 *   memory the page needs neither the network nor the old build again.
 * - `need()` is for when it should be on screen now and is not there yet. It
 *   keeps trying, sooner when the network comes back. If the server answers
 *   and the chunk still fails, this page is older than the server: it reloads
 *   onto the new build, but never over unfinished work, and only a few times
 *   an hour if that does not help. Never in the shopping app: that reload
 *   empties the caches the list opens from without a network, and on a weak
 *   line in a shop two misses and one answer are no sign of a new build.
 */
export interface OnDemandEnv {
  /** Does the server answer right now? A chunk that fails while it does is gone, not unreachable. */
  serverAnswers(): Promise<boolean>;
  /** Whether a reload may happen now. */
  mayReload(): boolean;
  reload(): void;
  onOnline(listener: () => void): () => void;
  /** Returns a function that cancels it. */
  after(ms: number, run: () => void): () => void;
}

export const NEED_RETRY_MS = [1_000, 5_000, 15_000, 30_000] as const;
export const PRELOAD_RETRY_MS = [30_000, 120_000, 600_000] as const;

/** Reloads allowed for missing chunks before the page stays as it is, until an hour has passed. */
const RELOADS = [0, 0, 0] as const;
const RELOADS_RESET_MS = 60 * 60_000;

const browserEnv: OnDemandEnv = {
  // The manifest: public, tiny, and not answered by the service worker (public/sw.js).
  serverAnswers: async () => {
    try {
      return (await fetch("/manifest.json", { cache: "no-store" })).ok;
    } catch {
      return false;
    }
  },
  mayReload: () =>
    !isOfflineShoppingPath(window.location.pathname) &&
    !hasUnsavedWork(document) &&
    staleBundleRetryDelayMs(RELOADS, RELOADS_RESET_MS) !== null,
  reload: () => {
    if (recoverFromStaleBundle()) noteStaleBundleRetry(RELOADS_RESET_MS);
  },
  onOnline: (listener) => {
    window.addEventListener("online", listener);
    return () => window.removeEventListener("online", listener);
  },
  after: (ms, run) => {
    const id = window.setTimeout(run, ms);
    return () => window.clearTimeout(id);
  },
};

export class OnDemandModule<T> {
  private value: T | null = null;
  private running: Promise<unknown> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly load: () => Promise<T>,
    /** `reloadWhenGone: false` for something that must not cost the page it is opened from. */
    private readonly options: { reloadWhenGone?: boolean } = {},
    private readonly env: OnDemandEnv = browserEnv,
  ) {}

  get = (): T | null => this.value;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** One attempt; the error, or null when the code is there. Never rejects. */
  private attempt(): Promise<unknown> {
    if (this.value) return Promise.resolve(null);
    // The bundler drops a chunk that failed, so asking again really asks again.
    this.running ??= Promise.resolve()
      .then(this.load)
      .then(
        (value) => {
          this.value = value;
          for (const listener of [...this.listeners]) listener();
          return null;
        },
        (error: unknown) => error ?? new Error("load failed"),
      )
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private keepTrying(delays: readonly number[], onFailure?: (error: unknown, failures: number) => Promise<void>) {
    let stopped = false;
    let failures = 0;
    let cancelRetry: (() => void) | undefined;
    let trying = false;
    const run = async () => {
      if (stopped || trying) return;
      trying = true;
      cancelRetry?.();
      const error = await this.attempt();
      if (error === null) {
        stop();
        return;
      }
      failures += 1;
      if (!stopped) await onFailure?.(error, failures);
      trying = false;
      if (!stopped) cancelRetry = this.env.after(delays[Math.min(failures, delays.length) - 1], () => void run());
    };
    const offOnline = this.env.onOnline(() => void run());
    const stop = () => {
      stopped = true;
      cancelRetry?.();
      offOnline();
    };
    void run();
    return stop;
  }

  /** Load it in the background. Returns a function that stops trying. */
  preload(): () => void {
    return this.keepTrying(PRELOAD_RETRY_MS);
  }

  /** It should be on screen. Returns a function for when it no longer should. */
  need(): () => void {
    return this.keepTrying(NEED_RETRY_MS, async (error, failures) => {
      // The first failure may be a server in the middle of restarting.
      if (failures < 2 || this.options.reloadWhenGone === false || !isChunkLoadError(error)) return;
      if ((await this.env.serverAnswers()) && this.env.mayReload()) this.env.reload();
    });
  }
}
