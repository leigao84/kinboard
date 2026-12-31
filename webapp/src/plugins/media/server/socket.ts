import WebSocket from "ws";
import { randomUUID } from "node:crypto";
import { maPlayer } from "../drivers/music-assistant";
import type { MediaPlayerReading } from "../types";
import { Songs } from "./songs";
import { StationCovers } from "./station-covers";
import { Stations } from "./stations";

export type Connection = { url: string; token: string };
type Pending = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  parts: unknown[];
  timer: NodeJS.Timeout;
};

/**
 * Why Music Assistant did not do it, and whether the request had left by then:
 * a command that was sent may have reached the speaker although no answer came.
 */
export type Failure = "unreachable" | "token_refused" | "timeout" | "refused";
export class MusicError extends Error {
  constructor(
    readonly failure: Failure,
    readonly sent: boolean,
    /** Music Assistant's own number for the reason, when it refused. */
    readonly code?: number,
  ) {
    super("Music Assistant unavailable: " + failure);
  }
}
/** By shape, not by class: a shared socket may come from another route's bundle, with a class of its own. */
export function musicError(e: unknown): Pick<MusicError, "failure" | "sent" | "code"> | undefined {
  return e instanceof Error && "failure" in e && "sent" in e ? (e as MusicError) : undefined;
}

// A speaker that wakes up, joins a group or resolves a stream takes its time.
const COMMAND_MS = 20000;
const READ_MS = 5000;
const LIBRARY_MS = 10000;
const PONG_MS = 3000;
const IDLE_MS = 120000;
const limitOf = (command: string) =>
  // Liking a song may search the services for it and add it to the library there.
  /favorites/.test(command) ? COMMAND_MS : command.startsWith("music/") ? LIBRARY_MS : isWrite(command) ? COMMAND_MS : READ_MS;
const isWrite = (command: string) =>
  command.startsWith("players/cmd/") ||
  (command.startsWith("player_queues/") &&
    command !== "player_queues/all" &&
    command !== "player_queues/items");

/** Follows one family's server, over whichever socket serves it (live.ts). */
export interface Watcher {
  /** While set, the socket is not closed for being idle. */
  held: boolean;
  up(): void;
  lost(): void;
  /** `id` is the player or queue it is about. */
  event(name: string, id: unknown): void;
  /** Something no event tells: another address or token, or none, or a mute sent from here. */
  changed(): void;
  /** A screen that asked by itself was given these. */
  answered(players: MediaPlayerReading[]): void;
}

// A socket belongs to one family and one credential pair. Never replay a
// write on reconnect: the first attempt might have reached the speaker.
export class MusicSocket {
  serverId?: string;
  private ws?: WebSocket;
  private pending = new Map<string, Pending>();
  private ready?: Promise<void>;
  private retry?: NodeJS.Timeout;
  private idle?: NodeJS.Timeout;
  private delay = 500;
  private closed = false;
  private snapshots = new Map<string, { at: number; value: Promise<unknown> }>();
  private probe?: NodeJS.Timeout;
  private logged?: Failure;
  readonly songs = new Songs(
    (player_id) => this.call("players/currently_playing_track", { player_id, library_only: true }),
    async (player_id) => {
      const all = await this.players();
      const raw = Array.isArray(all) ? all.find((p) => p?.player_id === player_id) : undefined;
      return maPlayer.safeParse(raw).data;
    },
    () => this.watcher()?.event("favorite_updated", undefined),
  );
  readonly covers = new StationCovers(
    (search_query) => this.call("music/search", { search_query, media_types: ["track"], limit: 10 }),
    () => this.watcher()?.event("favorite_updated", undefined),
  );
  readonly stations = new Stations(
    () => this.call("music/radios/library_items", { favorite: true, limit: 100, offset: 0 }),
    () => this.watcher()?.event("favorite_updated", undefined),
  );
  constructor(
    readonly config: Connection,
    private readonly watcher: () => Watcher | undefined = () => undefined,
  ) {}
  /** One line per change, with the host only: the address and the token stay out of the log. */
  private log(failure?: Failure) {
    if (failure === this.logged || this.closed) return;
    this.logged = failure;
    const where = "[media] Music Assistant at " + new URL(this.config.url).host;
    if (failure) console.warn(where + ": " + failure.replace("_", " "));
    else console.info(where + ": connected again");
  }
  /** A slow command says nothing about the connection. A ping does. */
  private checkAlive(ws: WebSocket) {
    if (this.probe || ws.readyState !== WebSocket.OPEN) return;
    this.probe = setTimeout(() => ws.terminate(), PONG_MS);
    ws.ping();
  }
  private async connect() {
    if (this.closed) throw new MusicError("unreachable", false);
    if (this.ready) return this.ready;
    clearTimeout(this.retry);
    const endpoint = new URL("/ws", this.config.url);
    endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
    const ws = (this.ws = new WebSocket(endpoint, {
      handshakeTimeout: 3000,
      maxPayload: 8 * 1024 * 1024,
      followRedirects: false,
    }));
    let reason: Failure = "unreachable";
    this.ready = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => ws.terminate(), 4000);
      let greeting = true;
      ws.on("error", () => ws.terminate());
      ws.on("pong", () => {
        clearTimeout(this.probe);
        this.probe = undefined;
      });
      ws.on("close", () => {
        clearTimeout(timeout);
        clearTimeout(this.probe);
        this.probe = undefined;
        this.log(reason);
        reject(new MusicError(reason, false));
        for (const entry of this.pending.values()) {
          clearTimeout(entry.timer);
          entry.reject(new MusicError(reason, true));
        }
        this.pending.clear();
        this.ready = undefined;
        this.snapshots.clear();
        this.songs.clear();
        this.covers.clear();
        this.stations.clear();
        if (!this.closed) {
          this.watcher()?.lost();
          this.retry = setTimeout(() => {
            void this.connect().catch(() => {});
          }, this.delay);
          this.delay = Math.min(this.delay * 2, 30000);
        }
      });
      ws.on("message", (raw) => {
        try {
          const data = JSON.parse(raw.toString());
          if (greeting) {
            greeting = false;
            if (typeof data.server_id !== "string" || !data.server_id || !data.schema_version)
              throw new MusicError("unreachable", false);
            this.serverId = data.server_id;
            void this.send("auth", { token: this.config.token })
              .then((ok) => {
                if (!ok) throw new MusicError("refused", true);
                if (ws.readyState !== WebSocket.OPEN) return;
                clearTimeout(timeout);
                this.delay = 500;
                this.log();
                resolve();
                this.watcher()?.up();
                if (!this.snapshots.has("players/all")) {
                  void this.players().catch(() => ws.terminate());
                  void this.queues().catch(() => {});
                }
              })
              .catch((e) => {
                if (musicError(e)?.failure === "refused") reason = "token_refused";
                ws.terminate();
              });
            return;
          }
          // MA sends both full objects and partial updates. Invalidate on
          // changes and coalesce the next read into a single authoritative sync.
          if (data.event) {
            if (/^(player|queue)/.test(data.event)) this.snapshots.clear();
            if (this.stations.heard(data.event, data.data)) {
              if (!this.closed) this.watcher()?.event("favorite_updated", data.object_id);
              return;
            }
            const favorite = /^(favorite_updated|media_item_deleted)$/.test(data.event);
            if (favorite && !this.songs.heard(data.event, data.object_id, data.data)) return;
            if (!this.closed) this.watcher()?.event(String(data.event), data.object_id);
            return;
          }
          const entry = this.pending.get(data.message_id);
          if (!entry) return;
          if (data.partial) {
            entry.parts.push(...data.result);
            return;
          }
          clearTimeout(entry.timer);
          this.pending.delete(data.message_id);
          if (data.error_code != null) entry.reject(new MusicError("refused", true, data.error_code));
          else entry.resolve(entry.parts.length ? entry.parts.concat(data.result ?? []) : data.result);
        } catch {
          ws.terminate();
        }
      });
    });
    return this.ready;
  }
  private send(command: string, args: object) {
    return new Promise<unknown>((resolve, reject) => {
      const ws = this.ws;
      if (ws?.readyState !== WebSocket.OPEN) return reject(new MusicError("unreachable", false));
      const message_id = randomUUID();
      // Only this one is given up: the others on the connection go on.
      const timer = setTimeout(() => {
        this.pending.delete(message_id);
        reject(new MusicError("timeout", true));
        this.checkAlive(ws);
      }, limitOf(command));
      this.pending.set(message_id, { resolve, reject, parts: [], timer });
      ws.send(JSON.stringify({ message_id, command, args }));
    });
  }
  async call(command: string, args: object = {}) {
    await this.connect();
    const result = await this.send(command, args);
    if (isWrite(command)) this.snapshots.clear();
    return result;
  }
  private snapshot(command: string, refresh: boolean, args?: object) {
    const cached = this.snapshots.get(command);
    if (!refresh && cached && Date.now() - cached.at <= 15000) return cached.value;
    const value = this.call(command, args);
    this.snapshots.set(command, { at: Date.now(), value });
    void value.catch(() => {
      if (this.snapshots.get(command)?.value === value) this.snapshots.delete(command);
    });
    return value;
  }
  players(refresh = false) {
    return this.snapshot("players/all", refresh);
  }
  queues(refresh = false) {
    return this.snapshot("player_queues/all", refresh);
  }
  /** The music services and folders it plays from. */
  services() {
    return this.snapshot("providers", false, { provider_type: "music" });
  }
  touch(onIdle: () => void) {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.watcher()?.held) return this.touch(onIdle);
      this.close();
      onIdle();
    }, IDLE_MS);
    this.idle.unref();
  }
  get open() {
    return this.ws?.readyState === WebSocket.OPEN;
  }
  close() {
    this.closed = true;
    clearTimeout(this.retry);
    clearTimeout(this.idle);
    clearTimeout(this.probe);
    this.ws?.terminate();
  }
}
// App Router may bundle the same module separately for different routes.
const shared = globalThis as typeof globalThis & {
  musicSockets?: Map<string, MusicSocket>;
  musicWatchers?: Map<string, Watcher>;
};
const sockets = (shared.musicSockets ??= new Map<string, MusicSocket>());
export const watchers = (shared.musicWatchers ??= new Map<string, Watcher>());
export function drop(family: string) {
  const socket = sockets.get(family);
  if (!socket) return;
  sockets.delete(family);
  socket.close();
  watchers.get(family)?.lost();
}
export const isOpen = (family: string) => !!sockets.get(family)?.open;
export function disconnect(family: string) {
  drop(family);
  watchers.get(family)?.changed();
}
export function connection(family: string, config: Connection) {
  let socket = sockets.get(family);
  if (!socket || socket.config.url !== config.url || socket.config.token !== config.token) {
    drop(family);
    socket = new MusicSocket(config, () => watchers.get(family));
    sockets.set(family, socket);
  }
  socket.touch(() => sockets.delete(family));
  return socket;
}
