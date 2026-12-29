import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";

type Speaker = { player_id: string; name: string; [field: string]: unknown };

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
  items: { queue_item_id: string; name: string }[] = [];
  /** Commands it leaves unanswered. */
  readonly mute = new Set<string>();
  private server!: WebSocketServer;

  constructor(readonly serverId = "stand-in") {}

  async start(host = "127.0.0.1", port = 0) {
    this.server = new WebSocketServer({ host, port, path: "/ws" });
    await once(this.server, "listening");
    this.server.on("connection", (ws) => {
      this.connections++;
      ws.send(JSON.stringify({ server_id: this.serverId, schema_version: 101 }));
      ws.on("message", (raw) => {
        const { message_id, command, args } = JSON.parse(raw.toString());
        this.calls.push(command);
        if (this.mute.has(command)) return;
        const answers: Record<string, unknown> = {
          auth: args.token === this.token,
          "players/all": this.players,
          "player_queues/all": this.queues,
          "player_queues/items": this.items,
        };
        ws.send(JSON.stringify({ message_id, result: answers[command] ?? null }));
      });
    });
    return this;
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
    this.queues.push({ queue_id: player_id, available: true, active: true, items: 3, current_index: 0, last_locked_index: 0 });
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
