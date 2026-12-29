import WebSocket from "ws";
import { websocketUrl } from "@/lib/ha-websocket";
import { HA_STATES_MAX_BYTES, type HaState } from "@/lib/home/ha-client";
import { applyEntityEvent } from "./entity-events";

/**
 * One connection to Home Assistant's WebSocket API that stays open and keeps
 * the family's states (`subscribe_entities`: all of them once, then only what
 * changes). It opens, reports and ends; when to try again is link.ts's.
 *
 * The same rules as every other request to Home Assistant: the address comes
 * checked from `haConnection` (http(s) only, no login in it), a redirect is
 * not followed, a certificate is checked as Node checks it for `fetch` (a
 * self-signed one needs NODE_EXTRA_CA_CERTS, as before), and the token goes
 * into the sign-in message and nowhere else, no log line and no error.
 */

/** Why a connection ended. `rejected`: the token. `unsupported`: no `subscribe_entities` there. */
export type SocketEnd = "lost" | "rejected" | "unsupported";

export interface SocketEvents {
  /** The states are complete: `states` now follows Home Assistant. */
  onReady: () => void;
  /** What a later message touched. */
  onChange: (ids: string[]) => void;
  /** Anything was heard. */
  onHeard: () => void;
  /** Once, however it ended. */
  onEnd: (why: SocketEnd) => void;
}

export interface HaSocket {
  readonly states: ReadonlyMap<string, HaState>;
  close: () => void;
}

export interface SocketTimes {
  /** Address to signed in. */
  open: number;
  /** Signed in to the full list. */
  states: number;
  /** Silent for this long: ask whether it is still there. */
  ping: number;
  /** Silent for this long: it is not. */
  dead: number;
}

export const SOCKET_TIMES: SocketTimes = { open: 10_000, states: 30_000, ping: 20_000, dead: 40_000 };

const SUBSCRIBE_ID = 1;

export function openHaSocket(base: URL, token: string, on: SocketEvents, times: SocketTimes = SOCKET_TIMES): HaSocket {
  const states = new Map<string, HaState>();
  let ended = false;
  let ready = false;
  let nextId = SUBSCRIBE_ID;
  let heardAt = Date.now();
  let watch: ReturnType<typeof setInterval> | null = null;

  const socket = new WebSocket(websocketUrl(base.toString()), {
    handshakeTimeout: times.open,
    followRedirects: false,
    // The list of a large house at once; the same bound as the REST answer.
    maxPayload: HA_STATES_MAX_BYTES,
    // A compressor per connection costs more memory than the home network saves.
    perMessageDeflate: false,
  });

  const end = (why: SocketEnd) => {
    if (ended) return;
    ended = true;
    clearTimeout(deadline);
    if (watch) clearInterval(watch);
    socket.terminate();
    on.onEnd(why);
  };
  let deadline = setTimeout(() => end("lost"), times.open);
  deadline.unref?.();

  const send = (message: Record<string, unknown>) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };

  socket.on("error", () => end("lost"));
  socket.on("close", () => end("lost"));
  socket.on("message", (raw: Buffer) => {
    if (ended) return;
    heardAt = Date.now();
    let frame: { type?: unknown; id?: unknown; success?: unknown; event?: unknown; error?: { code?: unknown } };
    try {
      frame = JSON.parse(raw.toString());
    } catch {
      return;
    }
    switch (frame?.type) {
      case "auth_required":
        return send({ type: "auth", access_token: token });
      case "auth_invalid":
        return end("rejected");
      case "auth_ok":
        clearTimeout(deadline);
        deadline = setTimeout(() => end("lost"), times.states);
        deadline.unref?.();
        return send({ id: nextId++, type: "subscribe_entities" });
      case "result":
        if (frame.id === SUBSCRIBE_ID && frame.success === false) {
          end(frame.error?.code === "unknown_command" ? "unsupported" : "lost");
        }
        return;
      case "pong":
        return on.onHeard();
      case "event": {
        if (frame.id !== SUBSCRIBE_ID) return;
        const touched = applyEntityEvent(states, frame.event);
        on.onHeard();
        if (ready) {
          if (touched.length > 0) on.onChange(touched);
          return;
        }
        ready = true;
        clearTimeout(deadline);
        watch = setInterval(() => {
          const silent = Date.now() - heardAt;
          if (silent >= times.dead) end("lost");
          else if (silent >= times.ping) send({ id: nextId++, type: "ping" });
        }, times.ping / 2);
        watch.unref?.();
        return on.onReady();
      }
    }
  });

  return {
    states,
    close: () => {
      if (ended) return;
      ended = true;
      clearTimeout(deadline);
      if (watch) clearInterval(watch);
      // Says goodbye, and does not wait long for the answer.
      socket.close(1000);
      setTimeout(() => socket.terminate(), 1_000).unref?.();
    },
  };
}
