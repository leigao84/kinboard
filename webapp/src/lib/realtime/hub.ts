import postgres from "postgres";
import type { HaLiveDelta, HaLiveStatus } from "@/lib/ha/live/messages";
import type { MediaLivePush } from "@/plugins/media/types";

/**
 * The change feed's server half: one LISTEN connection per server process,
 * fanned out to every open `/api/realtime` stream of the family a change
 * belongs to.
 *
 * The database announces each row change on the `tiedenwerk_changes` channel (and, for an older webapp, `kinboard_changes`, until 2.0)
 * (migrations/084_change_feed.sql). Postgres delivers a NOTIFY only to a
 * session that is listening at the moment it commits; there is no replay. So
 * whenever the connection comes up, the first time and after a loss, every
 * subscriber that was there before it is told to `resync` — refetch what it
 * shows — because anything committed until then is gone for good.
 *
 * Kept on `globalThis` so the dev server's hot reload, which re-evaluates this
 * module, reuses the one connection instead of opening another per edit.
 */

export const CHANGE_CHANNEL = "tiedenwerk_changes";

export type ChangeOp = "INSERT" | "UPDATE" | "DELETE";

/** One row change, as the trigger sends it. */
export interface ChangeEvent {
  table: string;
  op: ChangeOp;
  family_id: string;
  new: Record<string, unknown> | null;
  old: Record<string, unknown> | null;
}

/**
 * `down`: the database connection is lost; changes are not arriving until a
 * `resync` says it is back (and that anything missed must be refetched).
 */
export type HubMessage =
  | { kind: "change"; change: ChangeEvent }
  /** A device's own sensor saw somebody come or go. Kept in memory, so no row change says it. */
  | { kind: "presence"; deviceId: string }
  /** What changed in the family's Home Assistant, and whether that is being heard (lib/ha/live). In memory too. */
  | { kind: "ha"; delta: HaLiveDelta }
  | { kind: "ha_live"; status: HaLiveStatus }
  /** The same for the family's Music Assistant (plugins/media/server/live.ts). */
  | { kind: "media"; push: MediaLivePush }
  | { kind: "media_live"; up: boolean }
  | { kind: "resync" }
  | { kind: "down" };

/**
 * What was announced lately, for a screen that has just connected and read its
 * data before it did: how far back this knows about, and how long ago each
 * table last changed. Ages, not times, because the screen has its own clock.
 */
export interface RecentChanges {
  coversMs: number;
  tables: Record<string, number>;
}

type Listener = (message: HubMessage) => void;

export type HubStatus = "idle" | "connecting" | "listening" | "down";

/** Reconnect delays: 0.5 s doubling to 30 s. */
const BACKOFF_MIN_MS = 500;
const BACKOFF_MAX_MS = 30_000;
/**
 * A dead peer can leave a socket that looks open for a long time (a database
 * host that vanished rather than closed the connection). A cheap query on the
 * listening connection finds that out within one interval.
 */
const PING_INTERVAL_MS = 30_000;
const PING_TIMEOUT_MS = 10_000;

/** Parse a NOTIFY payload; anything not shaped like a change is dropped. */
export function parseChange(payload: string): ChangeEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.table !== "string" || typeof v.family_id !== "string") return null;
  if (v.op !== "INSERT" && v.op !== "UPDATE" && v.op !== "DELETE") return null;
  const row = (r: unknown) => (r && typeof r === "object" ? (r as Record<string, unknown>) : null);
  return { table: v.table, op: v.op, family_id: v.family_id, new: row(v.new), old: row(v.old) };
}

type Connect = (handlers: {
  onNotify: (payload: string) => void;
  onClose: () => void;
}) => Promise<{ ping: () => Promise<void>; end: () => Promise<void> }>;

/** The real connection: env from the compose file (POSTGRES_*). */
const connectPostgres: Connect = async ({ onNotify, onClose }) => {
  // `onnotify` is the option postgres.js's own `sql.listen()` is built on
  // (src/index.js), missing only from its type declarations. It is used
  // directly so that this module, not the library, owns the connection:
  // `sql.listen()` re-listens after a close once, and when that attempt
  // fails (the database still restarting) it swallows the error and never
  // tries again — a feed that is silently dead until the process restarts.
  const options: postgres.Options<Record<string, never>> & {
    onnotify: (channel: string, payload: string) => void;
  } = {
    host: process.env.POSTGRES_HOST || "localhost",
    port: Number(process.env.POSTGRES_PORT || 5432),
    user: process.env.POSTGRES_USER || "postgres",
    password: process.env.POSTGRES_PASSWORD,
    database: process.env.POSTGRES_DB || "postgres",
    max: 1,
    idle_timeout: 0,
    max_lifetime: null,
    fetch_types: false,
    keep_alive: 30,
    connect_timeout: 10,
    connection: { application_name: "kinboard-realtime" },
    onnotify: (channel, payload) => {
      if (channel === CHANGE_CHANNEL) onNotify(payload);
    },
    onclose: () => onClose(),
    onnotice: () => {},
  };
  const sql = postgres(options);
  try {
    await sql.unsafe(`LISTEN ${CHANGE_CHANNEL}`);
  } catch (err) {
    await sql.end({ timeout: 0 }).catch(() => {});
    throw err;
  }
  return {
    ping: async () => {
      await sql`select 1`;
    },
    end: () => sql.end({ timeout: 0 }),
  };
};

export class RealtimeHub {
  private readonly byFamily = new Map<string, Set<Listener>>();
  private status: HubStatus = "idle";
  /** Bumped per connection, so callbacks from a torn-down one are ignored. */
  private generation = 0;
  private connection: { ping: () => Promise<void>; end: () => Promise<void> } | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private attempts = 0;
  /** When the current connection began to listen; null while there is none. */
  private listeningSince: number | null = null;
  /** By family and table: when a change was last announced on this connection. */
  private readonly lastChange = new Map<string, Map<string, number>>();

  constructor(
    private readonly connect: Connect = connectPostgres,
    // Never the wall clock: a time sync must not make the past look shorter.
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** What this family changed since the connection began to listen, or null while nothing is being heard. */
  recentChanges(familyId: string): RecentChanges | null {
    if (this.listeningSince === null) return null;
    const now = this.now();
    const tables: Record<string, number> = {};
    for (const [table, at] of this.lastChange.get(familyId) ?? []) tables[table] = Math.round(now - at);
    return { coversMs: Math.floor(now - this.listeningSince), tables };
  }

  /** Tell the open streams that a device's sensor saw somebody come or go; the stream passes it to that device only. */
  announcePresence(deviceId: string): void {
    this.broadcast({ kind: "presence", deviceId });
  }

  /** Tell the open streams of one family something the database did not say. */
  announce(familyId: string, message: HubMessage): void {
    this.deliver(this.byFamily.get(familyId), message);
  }

  getStatus(): HubStatus {
    return this.status;
  }

  subscriberCount(): number {
    let n = 0;
    for (const set of this.byFamily.values()) n += set.size;
    return n;
  }

  /**
   * Receive `familyId`'s changes, and every resync. Starts the connection on
   * the first subscriber. Returns the unsubscribe.
   */
  subscribe(familyId: string, listener: Listener): () => void {
    let set = this.byFamily.get(familyId);
    if (!set) {
      set = new Set();
      this.byFamily.set(familyId, set);
    }
    set.add(listener);
    if (this.status === "idle") this.start();
    else if (this.status === "down") listener({ kind: "down" });

    return () => {
      const current = this.byFamily.get(familyId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) this.byFamily.delete(familyId);
    };
  }

  /** Hand one NOTIFY payload to the subscribers of its family, and only those. */
  dispatch(payload: string): void {
    const change = parseChange(payload);
    if (!change) return;
    // Remembered whether or not anybody is connected: it is for whoever connects next.
    let tables = this.lastChange.get(change.family_id);
    if (!tables) this.lastChange.set(change.family_id, (tables = new Map()));
    tables.set(change.table, this.now());
    this.deliver(this.byFamily.get(change.family_id), { kind: "change", change });
  }

  private deliver(listeners: Set<Listener> | undefined, message: HubMessage): void {
    for (const listener of [...(listeners ?? [])]) {
      try {
        listener(message);
      } catch {
        // One broken stream must not starve the others.
      }
    }
  }

  private broadcast(message: HubMessage): void {
    for (const set of this.byFamily.values()) this.deliver(set, message);
  }

  private start(): void {
    this.status = "connecting";
    void this.open();
  }

  private async open(): Promise<void> {
    const gen = ++this.generation;
    try {
      const connection = await this.connect({
        onNotify: (payload) => {
          if (gen === this.generation) this.dispatch(payload);
        },
        onClose: () => {
          if (gen === this.generation) this.lost("connection closed");
        },
      });
      if (gen !== this.generation) {
        await connection.end().catch(() => {});
        return;
      }
      // After a `down` — a lost connection, or a first one that was refused
      // (a server that started before its database) — every stream was told
      // the feed is paused, and only a resync tells it otherwise. A stream
      // that opened while the first connection was being made was told
      // nothing: what changed since then was heard by nobody, so it reads
      // again as well, and knows from this that changes arrive now.
      const wasDown = this.status === "down";
      this.connection = connection;
      this.status = "listening";
      this.listeningSince = this.now();
      this.attempts = 0;
      if (wasDown) console.info("[realtime] listening again; asking every screen to resync");
      this.broadcast({ kind: "resync" });
      this.pingTimer = setInterval(() => void this.ping(gen), PING_INTERVAL_MS);
      this.pingTimer.unref?.();
    } catch (err) {
      if (gen !== this.generation) return;
      this.lost(err instanceof Error ? err.message : String(err));
    }
  }

  private async ping(gen: number): Promise<void> {
    const connection = this.connection;
    if (!connection || gen !== this.generation) return;
    try {
      await Promise.race([
        connection.ping(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("ping timed out")), PING_TIMEOUT_MS).unref?.(),
        ),
      ]);
    } catch (err) {
      if (gen === this.generation) this.lost(err instanceof Error ? err.message : String(err));
    }
  }

  /** Tear the connection down and try again after a backoff. */
  private lost(reason: string): void {
    this.generation++;
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    // Whatever changes from here on is not heard, so nothing is known about before either.
    this.listeningSince = null;
    this.lastChange.clear();
    const old = this.connection;
    this.connection = null;
    void old?.end().catch(() => {});

    if (this.status !== "down") this.broadcast({ kind: "down" });
    this.status = "down";
    const delay = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** this.attempts);
    this.attempts++;
    console.warn(`[realtime] not listening (${reason}); retrying in ${delay} ms`);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.open();
    }, delay);
    this.retryTimer.unref?.();
  }
}

const globalForHub = globalThis as unknown as { __tiedenwerkRealtimeHub?: RealtimeHub };

/** The process's hub. */
export function getRealtimeHub(): RealtimeHub {
  if (!globalForHub.__tiedenwerkRealtimeHub) {
    globalForHub.__tiedenwerkRealtimeHub = new RealtimeHub();
  }
  return globalForHub.__tiedenwerkRealtimeHub;
}

/**
 * For /api/health: `null` when nothing has asked for the feed since the
 * process started (no screen open, so nothing to report), else whether the
 * LISTEN connection is up.
 */
export function realtimeHealth(): boolean | null {
  const hub = globalForHub.__tiedenwerkRealtimeHub;
  if (!hub || hub.getStatus() === "idle") return null;
  return hub.getStatus() === "listening";
}
