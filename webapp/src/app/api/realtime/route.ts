import { NextRequest } from "next/server";
import { requireSession } from "@/lib/require-session";
import { sessionTokenFrom, verifySession } from "@/lib/session";
import { getRealtimeHub, type HubMessage } from "@/lib/realtime/hub";
import { BUILD_ID } from "@/lib/build-id";
import { getHaLive } from "@/lib/ha/live/live";
import { getMusicLive } from "@/plugins/media/server/live";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/realtime — the family's row changes, as Server-Sent Events.
 *
 * Replaces the Supabase Realtime socket. The database announces each change
 * (migrations/084_change_feed.sql), the process's one LISTEN connection
 * receives it (lib/realtime/hub.ts), and this stream passes on the changes of
 * the session's family and no other. The family comes from the session, never
 * from the request, so a screen cannot ask for someone else's.
 *
 * Events:
 *   build   {id} — the server's build, once, first: a page of another build
 *           is out of date (lib/build-id.ts)
 *   recent  {coversMs, tables} — once, right after: how long ago each table of
 *           the family last changed, and how far back the server knows. Lets a
 *           screen read again only what changed while it was loading. Left out
 *           while the server itself is not listening
 *   change  {table, eventType, new, old} — the shape use-realtime.ts handles
 *   resync  the server's database connection is there, after a loss or for the
 *           first time since this stream opened; changes until now are lost,
 *           so refetch everything. After this or `recent` changes arrive
 *   presence  {} — the sensor of the session's own device saw somebody come or
 *           go (api/presence); sent to that device alone
 *   ha_live {up, link, seq} — whether the server hears Home Assistant's
 *           changes as they happen (lib/ha/live); on connecting only when it does
 *   ha      {link, seq, entities, removed, at} — the entities of the family's
 *           screens that changed, as /api/homeassistant/family-states answers them
 *   media_live {up} — whether the server hears Music Assistant's changes as
 *           they happen (plugins/media/server/live.ts); on connecting only when it does
 *   media   {players, queues} — the family's players of Music Assistant after a
 *           change, as /api/media-players/states answers them, and the ids of those
 *           whose queue changed; on connecting as they are now
 *   down    the server has lost its database connection; changes are not
 *           arriving until the next resync
 *
 * A comment line every 25 s keeps proxies (Kong's 60 s read timeout among
 * them) from closing an idle stream and lets the server notice a gone client.
 * The session is checked again every five minutes, so a device removed in
 * Settings stops receiving within that time; the stream then ends, and the
 * screen's reconnect is answered with a 401.
 */

const HEARTBEAT_MS = 25_000;
const RECHECK_SESSION_MS = 5 * 60_000;
/**
 * Messages waiting for a client that no longer reads them (a phone gone to
 * sleep behind a proxy). Past this the stream ends; the page opens a new one
 * and reads everything again.
 */
const MAX_WAITING = 1_000;

export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  const { familyId, deviceId } = auth.session;
  const token = sessionTokenFrom(request.cookies);

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (text: string) => {
        if (closed) return;
        if ((controller.desiredSize ?? 0) < -MAX_WAITING) return cleanup();
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          cleanup();
        }
      };

      const onMessage = (message: HubMessage) => {
        if (message.kind === "change") {
          const { table, op, new: next, old } = message.change;
          send(`event: change\ndata: ${JSON.stringify({ table, eventType: op, new: next ?? {}, old: old ?? {} })}\n\n`);
        } else if (message.kind === "presence") {
          if (message.deviceId === deviceId) send("event: presence\ndata: {}\n\n");
        } else if (message.kind === "ha") {
          send(`event: ha\ndata: ${JSON.stringify(message.delta)}\n\n`);
        } else if (message.kind === "ha_live") {
          send(`event: ha_live\ndata: ${JSON.stringify(message.status)}\n\n`);
        } else if (message.kind === "media") {
          send(`event: media\ndata: ${JSON.stringify(message.push)}\n\n`);
        } else if (message.kind === "media_live") {
          send(`event: media_live\ndata: ${JSON.stringify({ up: message.up })}\n\n`);
        } else {
          send(`event: ${message.kind}\ndata: {}\n\n`);
        }
      };

      const hub = getRealtimeHub();
      const unsubscribe = hub.subscribe(familyId, onMessage);
      const homeAssistant = getHaLive();
      const releaseHomeAssistant = homeAssistant.addScreen(familyId);
      const music = getMusicLive();
      const releaseMusic = music.addScreen(familyId);

      // A named event, not an SSE comment: browsers drop comments without
      // telling the page, and the page needs to see the stream is alive.
      // When the server goes away behind a proxy that keeps the browser's
      // side open (Traefik during a container swap), silence is the only
      // sign — use-realtime.ts reconnects after three missed pings.
      const heartbeat = setInterval(() => send("event: ping\ndata: {}\n\n"), HEARTBEAT_MS);
      const recheck = setInterval(() => {
        void verifySession(token).then((session) => {
          if (!session || session.familyId !== familyId) cleanup();
        });
      }, RECHECK_SESSION_MS);

      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        clearInterval(recheck);
        unsubscribe();
        releaseHomeAssistant();
        releaseMusic();
        request.signal.removeEventListener("abort", cleanup);
        try {
          controller.close();
        } catch {
          // Already closed by the client going away.
        }
      };
      request.signal.addEventListener("abort", cleanup);

      // Tell the browser how long to wait before reconnecting on its own, and
      // flush the headers through any buffering proxy straight away.
      send(`retry: 3000\n: open\n\nevent: build\ndata: ${JSON.stringify({ id: BUILD_ID })}\n\n`);
      // Read after subscribing: a change in between arrives as a change.
      const recent = hub.recentChanges(familyId);
      if (recent) send(`event: recent\ndata: ${JSON.stringify(recent)}\n\n`);
      const listening = homeAssistant.status(familyId);
      if (listening.up) send(`event: ha_live\ndata: ${JSON.stringify(listening)}\n\n`);
      const players = music.players(familyId);
      if (players) {
        onMessage({ kind: "media_live", up: true });
        onMessage({ kind: "media", push: { players, queues: [] } });
      }
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
