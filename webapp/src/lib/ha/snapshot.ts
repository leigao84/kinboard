/**
 * One short-lived snapshot of Home Assistant's `GET /api/states` per family,
 * so every reader on the server asks Home Assistant once instead of once
 * each.
 *
 * - While a screen is connected the server listens to Home Assistant
 *   (lib/ha/live), and the snapshot is what it has heard: nothing is asked.
 * - Otherwise, and while that connection is down, on demand: a snapshot younger
 *   than SNAPSHOT_MAX_AGE_MS is handed out again; an older one is fetched anew.
 * - Single flight: callers that arrive while a request is out wait for that
 *   request, and all of them get the same snapshot or the same rejection.
 * - A refused token (401/403) is an answer, cached like one, with
 *   `tokenRejected: true` and no states. A network error, a 5xx or an
 *   oversized answer is not cached, so the next call asks again.
 * - The cache key includes a hash of the address and token, so a changed
 *   setting is never answered from the old connection's snapshot.
 *   `invalidateSnapshot` drops a family's snapshot outright (after a service
 *   call has changed something, or the settings were saved).
 *
 * Held on `globalThis`, so every route bundle in the process and a dev
 * server's hot reload share one cache.
 *
 * `io` exists for the specs; the server passes nothing.
 */

import type { HomeAssistantSettings } from "@/types/home-assistant";
import { HomeUpstreamError } from "@/lib/home/errors";
import { connectionKey } from "@/lib/ha/connection-key";
import { haContactLost, noteHaContact } from "@/lib/ha/contact";
import type { HaLive } from "@/lib/ha/live/live";
import type { HaLivePosition } from "@/lib/ha/live/messages";
import {
  HA_STATES_MAX_BYTES,
  haConnection,
  haFetch,
  haStatesUrl,
  readJsonAtMost,
  toState,
  type HaIo,
  type HaState,
} from "@/lib/home/ha-client";

export interface Snapshot {
  states: HaState[];
  fetchedAt: number;
  tokenRejected: boolean;
  /** Out of the live connection, and where it stood: what a screen's later messages go on from. */
  live?: HaLivePosition;
}

export interface SnapshotIo {
  fetch?: typeof fetch;
  now?: () => number;
  settings?: () => Promise<{ url: string; token: string } | null>;
  /** ha-client's own settings hook, so a `HaIo` passes straight through. */
  loadSettings?: HaIo["loadSettings"];
}

export const SNAPSHOT_MAX_AGE_MS = 5_000;

interface Entry {
  snapshot?: Snapshot;
  inflight?: Promise<Snapshot>;
}

const g = globalThis as { __tiedenwerkHaSnapshots?: Map<string, Entry> };
const cache: Map<string, Entry> = (g.__tiedenwerkHaSnapshots ??= new Map());

/** The live connections, if this process has any (lib/ha/live/live.ts); read here, so that only the stream's route loads them. */
const liveHolder = globalThis as { __tiedenwerkHaLive?: HaLive };

/** `io.settings` in the shape `haConnection` reads; without it `io.loadSettings`, else ha-client's own loader. */
function connectionIo(io: SnapshotIo): HaIo {
  const settings = io.settings;
  if (!settings) return io.loadSettings ? { loadSettings: io.loadSettings } : {};
  return {
    loadSettings: async (): Promise<HomeAssistantSettings | null> => {
      const s = await settings();
      return s ? { url: s.url, access_token: s.token } : null;
    },
  };
}

/**
 * A number per injected `fetch`, so a snapshot is only handed to callers
 * that would have asked the same way. The server never injects one (tag "");
 * a spec's stub gets its own entries and is not answered from another stub's.
 */
const fetchTags = new WeakMap<typeof fetch, number>();
let nextFetchTag = 0;
function fetchTag(doFetch: typeof fetch | undefined): string {
  if (!doFetch) return "";
  let tag = fetchTags.get(doFetch);
  if (tag === undefined) {
    tag = ++nextFetchTag;
    fetchTags.set(doFetch, tag);
  }
  return `:f${tag}`;
}

function cacheKey(familyId: string, url: string, token: string, doFetch: typeof fetch | undefined): string {
  return `${familyId}:${connectionKey(url, token)}${fetchTag(doFetch)}`;
}

/** Drop every snapshot of this family, whatever connection it was taken with. */
export function invalidateSnapshot(familyId: string): void {
  const prefix = `${familyId}:`;
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}

async function fetchSnapshot(base: URL, token: string, doFetch: typeof fetch, fetchedAt: number): Promise<Snapshot> {
  const response = await haFetch(haStatesUrl(base), token, doFetch);
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => undefined);
    return { states: [], fetchedAt, tokenRejected: true };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new HomeUpstreamError(`Home Assistant returned ${response.status}`);
  }
  let body: unknown;
  try {
    body = await readJsonAtMost(response, HA_STATES_MAX_BYTES);
  } catch (err) {
    if (err instanceof HomeUpstreamError) throw err;
    throw new HomeUpstreamError("Home Assistant returned an unexpected answer");
  }
  if (!Array.isArray(body)) throw new HomeUpstreamError("Home Assistant returned an unexpected answer");
  const states: HaState[] = [];
  for (const item of body) {
    const state = toState(item);
    if (state) states.push(state);
  }
  return { states, fetchedAt, tokenRejected: false };
}

/**
 * The family's current snapshot of `GET /api/states`, at most
 * SNAPSHOT_MAX_AGE_MS old.
 *
 * Throws `HomeUnavailable` (not connected, or the settings unreadable) or
 * `HomeUpstreamError` (asked and no usable answer). A refused token resolves
 * with `tokenRejected: true`.
 */
export async function getSnapshot(familyId: string, io: SnapshotIo = {}): Promise<Snapshot> {
  const now = io.now ?? Date.now;
  // The same "is Home Assistant connected" rule as every other reader:
  // HomeUnavailable when it is not, before any request.
  const { base, token } = await haConnection(familyId, connectionIo(io));

  // Not for a spec's own `fetch`: it is to be asked.
  const live = io.fetch ? undefined : liveHolder.__tiedenwerkHaLive;
  const heard = await live?.snapshot(familyId, connectionKey(base.href, token));
  if (heard) return heard;

  const key = cacheKey(familyId, base.href, token, io.fetch);
  let entry = cache.get(key);
  if (!entry) {
    // A new connection for this family: the old one's snapshots are of no further use.
    invalidateSnapshot(familyId);
    entry = {};
    cache.set(key, entry);
  }
  if (entry.snapshot && now() - entry.snapshot.fetchedAt < SNAPSHOT_MAX_AGE_MS) return entry.snapshot;
  if (entry.inflight) return entry.inflight;

  const current = entry;
  const inflight = (async () => {
    try {
      const snapshot = await fetchSnapshot(base, token, io.fetch ?? fetch, now());
      // Written to this entry only: if it was invalidated meanwhile, the
      // result goes nowhere and the next caller asks again.
      current.snapshot = snapshot;
      if (!io.fetch && !snapshot.tokenRejected) {
        noteHaContact(familyId, snapshot.fetchedAt);
        live?.readingWorked(familyId, connectionKey(base.href, token), true);
      }
      return snapshot;
    } catch (err) {
      if (!io.fetch) {
        haContactLost(familyId);
        live?.readingWorked(familyId, connectionKey(base.href, token), false);
      }
      throw err;
    } finally {
      current.inflight = undefined;
    }
  })();
  current.inflight = inflight;
  return inflight;
}
