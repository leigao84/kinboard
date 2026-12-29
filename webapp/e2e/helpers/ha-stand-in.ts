import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";

/**
 * A stand-in Home Assistant for specs: `GET /api/states` and `/api/config`,
 * `POST /api/services/…`, and the WebSocket API with sign-in,
 * `subscribe_entities` and `ping`, over real sockets on this machine.
 *
 * It counts what it is asked, so a spec can say what the server did not ask.
 */
export interface StandInState {
  s: string;
  a: Record<string, unknown>;
  /** Seconds since 1970, as Home Assistant counts. */
  lc: number;
  lu?: number;
}

const iso = (seconds: number) => new Date(seconds * 1000).toISOString().replace("Z", "000+00:00");

export class HaStandIn {
  readonly states = new Map<string, StandInState>();
  token = "good";
  /** `GET /api/states` answered, and their size. */
  reads = 0;
  readBytes = 0;
  signIns = 0;
  refusals = 0;
  connections = 0;
  readonly closeCodes: number[] = [];
  readonly services: Array<{ path: string; body: unknown }> = [];
  /** Answers to other WebSocket commands, by type; undefined is "unknown_command". */
  commands: Record<string, (message: Record<string, unknown>) => unknown> = {};
  /** Scenes made in Home Assistant, by their id. */
  readonly scenes: Record<string, unknown> = {};
  /** An old Home Assistant, without `subscribe_entities`. */
  old = false;
  /** Takes messages and answers nothing. */
  silent = false;
  private readonly subscribers = new Map<WebSocket, number>();
  private constructor(private readonly server: Server, private readonly sockets: WebSocketServer) {}

  static async start(port = 0, host = "127.0.0.1"): Promise<HaStandIn> {
    const server = createServer();
    const sockets = new WebSocketServer({ noServer: true });
    const self = new HaStandIn(server, sockets);
    server.on("request", (req, res) => {
      const answer = (status: number, body: unknown) => {
        const text = JSON.stringify(body);
        res.writeHead(status, { "content-type": "application/json" }).end(text);
        return text.length;
      };
      if (req.headers.authorization !== `Bearer ${self.token}`) return void answer(401, { message: "unauthorized" });
      const path = req.url ?? "/";
      if (path === "/api/states") {
        self.reads++;
        self.readBytes += answer(200, [...self.states].map(([id, v]) => self.rest(id, v)));
        return;
      }
      if (path === "/api/config") return void answer(200, { location_name: "Zuhause", version: "2026.12.1", state: "RUNNING" });
      if (path.startsWith("/api/config/scene/config/")) {
        const scene = self.scenes[path.slice("/api/config/scene/config/".length)];
        return void answer(scene ? 200 : 404, scene ?? { message: "Resource not found" });
      }
      if (path.startsWith("/api/states/")) {
        const id = decodeURIComponent(path.slice("/api/states/".length));
        const state = self.states.get(id);
        return void (state ? answer(200, self.rest(id, state)) : answer(404, { message: "Entity not found." }));
      }
      if (path.startsWith("/api/services/")) {
        let text = "";
        req.on("data", (part) => (text += part));
        req.on("end", () => {
          self.services.push({ path: path.slice("/api/services/".length), body: JSON.parse(text || "{}") });
          answer(200, []);
        });
        return;
      }
      answer(404, {});
    });
    server.on("upgrade", (req, socket, head) => {
      if (req.url !== "/api/websocket") return socket.destroy();
      sockets.handleUpgrade(req, socket, head, (ws) => self.greet(ws));
    });
    await new Promise<void>((resolve) => server.listen(port, host, resolve));
    return self;
  }

  get port(): number {
    return (this.server.address() as AddressInfo).port;
  }
  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }
  /** Who is listening right now. */
  get listening(): number {
    return this.subscribers.size;
  }

  private rest(id: string, v: StandInState) {
    return { entity_id: id, state: v.s, attributes: v.a, last_changed: iso(v.lc), last_updated: iso(v.lu ?? v.lc) };
  }

  private greet(ws: WebSocket) {
    this.connections++;
    const say = (message: unknown) => !this.silent && ws.send(JSON.stringify(message));
    say({ type: "auth_required", ha_version: "2026.12.1" });
    ws.on("close", (code) => {
      this.subscribers.delete(ws);
      this.closeCodes.push(code);
    });
    ws.on("message", (raw) => {
      const message = JSON.parse(String(raw)) as Record<string, unknown>;
      if (message.type === "auth") {
        this.signIns++;
        if (message.access_token === this.token) return say({ type: "auth_ok" });
        this.refusals++;
        say({ type: "auth_invalid", message: "Invalid access token or password" });
        return ws.close();
      }
      if (message.type === "ping") return say({ id: message.id, type: "pong" });
      if (message.type === "subscribe_entities" && !this.old) {
        say({ id: message.id, type: "result", success: true, result: null });
        this.subscribers.set(ws, message.id as number);
        return say({ id: message.id, type: "event", event: { a: Object.fromEntries(this.states) } });
      }
      const command = this.commands[String(message.type)];
      if (!command) {
        return say({ id: message.id, type: "result", success: false, error: { code: "unknown_command", message: "Unknown command." } });
      }
      say({ id: message.id, type: "result", success: true, result: command(message) });
    });
  }

  private tell(event: unknown) {
    if (this.silent) return;
    for (const [ws, id] of this.subscribers) ws.send(JSON.stringify({ id, type: "event", event }));
  }

  /** An entity as it is from the start; nobody is told. */
  put(id: string, s: string, a: Record<string, unknown> = {}, lc = 1_798_538_400.25) {
    this.states.set(id, { s, a, lc });
  }

  /** An entity changes, and whoever listens hears it the way Home Assistant says it. */
  change(id: string, s: string, a?: Record<string, unknown>) {
    const before = this.states.get(id);
    const now = Date.now() / 1000;
    if (!before) {
      this.put(id, s, a, now);
      return this.tell({ a: { [id]: this.states.get(id) } });
    }
    const next: StandInState = { s, a: a ?? before.a, lc: s === before.s ? before.lc : now, lu: now };
    this.states.set(id, next);
    const plus: Record<string, unknown> = {};
    if (s !== before.s) Object.assign(plus, { s, lc: now });
    else plus.lu = now;
    const added = Object.fromEntries(Object.entries(next.a).filter(([k, v]) => before.a[k] !== v));
    if (Object.keys(added).length > 0) plus.a = added;
    const gone = Object.keys(before.a).filter((k) => !(k in next.a));
    this.tell({ c: { [id]: { "+": plus, ...(gone.length > 0 ? { "-": { a: gone } } : {}) } } });
  }

  remove(id: string) {
    this.states.delete(id);
    this.tell({ r: [id] });
  }

  /** The connections break, as on a restart; new ones are welcome. */
  drop() {
    for (const ws of this.sockets.clients) ws.terminate();
  }

  async stop(): Promise<void> {
    this.drop();
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

/** Waits until `ready` holds, for at most `ms`. */
export async function until(ready: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > end) throw new Error(`not within ${ms} ms: ${ready}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
