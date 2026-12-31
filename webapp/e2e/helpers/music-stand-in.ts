import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";

type Args = Record<string, unknown>;
type Speaker = { player_id: string; name: string; [field: string]: unknown };

/** Something in its library, or with another `provider` only in that service. */
export interface StandInItem {
  item_id: string;
  provider: string;
  uri: string;
  name: string;
  media_type: "track" | "album" | "artist" | "playlist" | "radio";
  favorite: boolean;
  [field: string]: unknown;
}
/** The names of the listings; what a search finds of the stations is called "radio". */
const LISTS = { tracks: "track", albums: "album", artists: "artist", playlists: "playlist", radios: "radio" } as const;
/** Music Assistant's numbers for "not found", "cannot be done now" and "not allowed to this access key". */
const NOT_FOUND = 2, UNPLAYABLE = 11, NOT_ALLOWED = 22;
class Refused extends Error {
  constructor(readonly code: number) {
    super();
  }
}

/**
 * A stand-in Music Assistant for specs: its WebSocket API with sign-in, the
 * players, the queues and the events, over real sockets. It counts what it is
 * asked.
 */
export class MusicStandIn {
  readonly calls: string[] = [];
  connections = 0;
  token = "good";
  players: Speaker[] = [];
  queues: { queue_id: string; [field: string]: unknown }[] = [];
  items: { queue_item_id: string; name: string; [field: string]: unknown }[] = [];
  /** What was asked with what, in order. */
  readonly asked: { command: string; args: Args }[] = [];
  library: StandInItem[] = [];
  /** By an album's, a playlist's or an artist's address: the addresses of what is in it. */
  readonly holds = new Map<string, string[]>();
  /** Addresses of what was played, the latest first. */
  recent: string[] = [];
  /** By player: the address of the song that plays, for its heart. */
  readonly current = new Map<string, string>();
  services: object[] = [];
  /** False: a token that may not change the library. */
  mayWrite = true;
  /** Commands it leaves unanswered. */
  readonly mute = new Set<string>();
  /** Commands whose answer waits for the promise this returns. */
  hold?: (command: string) => Promise<void> | undefined;
  private server!: WebSocketServer;

  constructor(readonly serverId = "stand-in") {}

  async start(host = "127.0.0.1", port = 0) {
    this.server = new WebSocketServer({ host, port, path: "/ws" });
    await once(this.server, "listening");
    this.server.on("connection", (ws) => {
      this.connections++;
      ws.send(JSON.stringify({ server_id: this.serverId, schema_version: 101 }));
      ws.on("message", async (raw) => {
        const { message_id, command, args } = JSON.parse(raw.toString());
        this.calls.push(command);
        this.asked.push({ command, args: args ?? {} });
        if (this.mute.has(command)) return;
        const held = this.hold?.(command);
        if (held) await held;
        const answers: Record<string, unknown> = {
          auth: args.token === this.token,
          "players/all": this.players,
          "player_queues/all": this.queues,
          "player_queues/items": this.items,
        };
        try {
          const result = answers[command] ?? this.answer(command, args ?? {}) ?? null;
          ws.send(JSON.stringify({ message_id, result }));
        } catch (e) {
          if (!(e instanceof Refused)) throw e;
          ws.send(JSON.stringify({ message_id, error_code: e.code, details: "refused" }));
        }
      });
    });
    return this;
  }
  /** What was sent with `command`, in order. */
  sent(command: string) {
    return this.asked.filter((a) => a.command === command).map((a) => a.args);
  }
  /** Puts something into the library, or into a service's catalogue. */
  put(media_type: StandInItem["media_type"], name: string, more: Args = {}) {
    const provider = String(more.provider ?? "library");
    const item_id = String(this.library.length + 1);
    const item: StandInItem = {
      item_id, provider, uri: `${provider}://${media_type}/${item_id}`, name, media_type, favorite: false, ...more,
    };
    this.library.push(item);
    return item;
  }
  private at(uri: unknown) {
    const item = this.library.find((i) => i.uri === uri);
    if (!item) throw new Refused(NOT_FOUND);
    return item;
  }
  private like(item: StandInItem, favorite: boolean) {
    if (!this.mayWrite) throw new Refused(NOT_ALLOWED);
    item.favorite = favorite;
    const { uri, media_type, item_id } = item;
    this.emit("favorite_updated", uri, { uri, media_type, item_id, favorite, user_id: "somebody" });
  }
  private inside(args: Args, kind: string, media_type: string) {
    const from = this.at(`${args.provider_instance_id_or_domain}://${kind}/${args.item_id}`);
    return (this.holds.get(from.uri) ?? []).map((uri) => this.at(uri)).filter((i) => i.media_type === media_type);
  }
  private answer(command: string, args: Args): unknown {
    const page = (all: unknown[]) => {
      const offset = Number(args.offset ?? 0);
      return all.slice(offset, offset + Number(args.limit ?? 500));
    };
    const list = /^music\/(\w+)\/(library_items|get)$/.exec(command);
    if (list) {
      const type = LISTS[list[1] as keyof typeof LISTS];
      if (list[2] === "get") return this.at(`${args.provider_instance_id_or_domain}://${type}/${args.item_id}`);
      return page(this.library.filter((i) => i.provider === "library" && i.media_type === type && (!args.favorite || i.favorite)));
    }
    if (command.startsWith("player_queues/")) return this.change(command.slice("player_queues/".length), args);
    const song = this.library.find((i) => i.uri === this.current.get(String(args.player_id)));
    switch (command) {
      case "providers":
        return this.services;
      case "music/recently_played_items":
        return page(this.recent.map((uri) => this.at(uri)));
      case "music/search": {
        const wanted = args.media_types as string[];
        const asked = String(args.search_query).toLowerCase();
        const called = (i: StandInItem) => [i.name, ...((i.artists as { name: string }[] | undefined) ?? []).map((a) => `${a.name} - ${i.name}`)];
        const found = this.library.filter((i) => called(i).some((name) => name.toLowerCase().includes(asked)));
        return Object.fromEntries(
          Object.entries(LISTS).map(([name, type]) => [
            name === "radios" ? "radio" : name,
            wanted.includes(type) ? page(found.filter((i) => i.media_type === type)) : [],
          ]),
        );
      }
      case "music/albums/album_tracks":
        return page(this.inside(args, "album", "track"));
      case "music/playlists/playlist_tracks":
        return page(this.inside(args, "playlist", "track"));
      case "music/artists/artist_tracks":
        return page(this.inside(args, "artist", "track"));
      case "music/artists/artist_albums":
        return page(this.inside(args, "artist", "album"));
      case "music/artists/top_tracks":
        return page(this.inside(args, "artist", "track").filter((i) => i.provider !== "library"));
      case "music/get_library_item":
        return this.library.find((i) => i.provider === "library" && i.media_type === args.media_type && i.same === args.item_id);
      case "music/favorites/add_item":
        return this.like(this.at(args.item), true);
      case "music/favorites/remove_item":
        return this.like(this.at(`library://${args.media_type}/${args.library_item_id}`), false);
      case "players/currently_playing_track":
        return song;
      case "players/add_currently_playing_to_favorites":
        if (!this.mayWrite) throw new Refused(NOT_ALLOWED);
        if (!song) throw new Refused(UNPLAYABLE);
        return this.like(song, true);
    }
  }
  private change(command: string, { queue_id, ...args }: Args) {
    const set = (change: object) => {
      this.queues = this.queues.map((q) => (q.queue_id === queue_id ? { ...q, ...change } : q));
      this.emit("queue_updated", String(queue_id));
    };
    if (command === "shuffle") set({ shuffle_enabled: args.shuffle_enabled });
    if (command === "repeat") set({ repeat_mode: args.repeat_mode });
    if (command === "play_media") {
      this.at(args.media);
      if (args.start_item) this.at(args.start_item);
      set(args.shuffle === undefined ? {} : { shuffle_enabled: args.shuffle });
    }
  }
  get port() {
    return (this.server.address() as AddressInfo).port;
  }
  get url() {
    return "http://127.0.0.1:" + this.port;
  }
  /** Connections open now. */
  get open() {
    return this.server.clients.size;
  }
  /** How often it was asked for its players. */
  get reads() {
    return this.calls.filter((c) => c === "players/all").length;
  }
  add(player_id: string, more: object = {}) {
    this.players.push({
      player_id, name: player_id, available: true, playback_state: "playing", volume_level: 20,
      supported_features: ["volume_set", "seek"],
      ...more,
    });
    this.queues.push({ queue_id: player_id, available: true, active: true, items: 3, current_index: 0, last_locked_index: 0,
      shuffle_enabled: false, repeat_mode: "off", is_dynamic: false });
    this.play(player_id, "Morgenlicht", 10);
  }
  play(player_id: string, title: string, elapsed_time: number, at = Date.now() / 1000) {
    this.set(player_id, { current_media: { title, duration: 600, elapsed_time, elapsed_time_last_updated: at } });
  }
  set(player_id: string, change: object) {
    this.players = this.players.map((p) => (p.player_id === player_id ? { ...p, ...change } : p));
  }
  emit(event: string, object_id: string, data: unknown = {}) {
    for (const ws of this.server.clients) ws.send(JSON.stringify({ event, object_id, data }));
  }
  async stop() {
    for (const ws of this.server.clients) ws.terminate();
    await new Promise((resolve) => this.server.close(resolve));
  }
}
