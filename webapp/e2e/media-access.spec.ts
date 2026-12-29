import { once } from "node:events";
import { WebSocketServer } from "ws";
import { disconnect } from "../src/plugins/media/server/socket";
import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { GET as settings, POST as testConnection } from "../src/app/api/media-players/music-assistant/route";
import { GET as states } from "../src/app/api/media-players/states/route";
import { PATCH as change } from "../src/app/api/media-players/[id]/route";
import { POST as addPlayer } from "../src/app/api/media-players/route";
import { POST as command } from "../src/app/api/media-players/[id]/command/route";
import { GET as read, POST as write } from "../src/app/api/integration/v1/media/route";
import { hashIntegrationToken } from "../src/lib/integration-auth";
import { installRouteDbStub, rows, routeDbAnswer, STUB_FAMILY, stubCookie } from "./helpers/route-db-stub";

installRouteDbStub();
const fetchBefore = globalThis.fetch;
const token = "kbi_media_test";
const player = "c1a0de00-5e55-4000-8000-0000000fa099";
const origin = "http://localhost/api/media-players";
const api = "http://localhost/api/integration/v1/media";
const auth = { authorization: "Bearer " + token };
const headers = { cookie: stubCookie };
let scopes: string[] = [];
let reads: string[] = [];
let devices: unknown[] = [];
test.beforeEach(() => {
  scopes = [];
  reads = [];
  devices = [];
  rows.integration_secrets = [
    {
      family_id: STUB_FAMILY,
      key: "music_assistant",
      value: { url: "http://example.invalid", token: "secret_value" },
    },
  ];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.pathname.endsWith("/integration_tokens") && (!init?.method || init.method === "GET")) {
      return Response.json([
        {
          id: "tok",
          family_id: STUB_FAMILY,
          name: "Assistant",
          scopes,
          token_hash: hashIntegrationToken(token),
          expires_at: null,
          revoked_at: null,
          last_used_at: new Date().toISOString(),
          oauth_client_id: null,
          resource: null,
        },
      ]);
    }
    if (url.pathname.endsWith("/media_players")) {
      reads.push(url.searchParams.get("family_id") ?? "");
      // Even an accidentally over-broad admin query must not admit this row.
      return Response.json([
        ...devices,
        {
          id: player,
          driver: "music_assistant",
          family_id: "foreign",
          config: { player_id: "foreign", server_id: "test", mcp: true },
        },
      ]);
    }
    const answer = routeDbAnswer(input, init);
    if (!answer) throw new Error("unexpected upstream call");
    return answer;
  };
});
test.afterEach(() => {
  globalThis.fetch = fetchBefore;
});
test("settings never return the token or reuse it at a different origin", async () => {
  const url = origin + "/music-assistant";
  const result = await settings(new NextRequest(url, { headers }));
  expect(await result.json()).toEqual({ url: "http://example.invalid" });
  const change = await testConnection(
    new NextRequest(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ url: "http://127.0.0.1:7777", save: true }),
    }),
  );
  expect(change.status).toBe(400);
  expect(await change.text()).not.toContain("secret_value");
  expect((await settings(new NextRequest(url + "?family_id=other", { headers }))).status).toBe(401);
});
test("session endpoints deny foreign players and require authentication", async () => {
  expect((await states(new NextRequest(origin + "/states"))).status).toBe(401);
  expect(await (await states(new NextRequest(origin + "/states", { headers }))).json()).toEqual({
    players: [],
  });
  const result = await command(
    new NextRequest(origin + "/" + player + "/command", {
      headers,
      method: "POST",
      body: JSON.stringify({ kind: "play" }),
    }),
    { params: Promise.resolve({ id: player }) },
  );
  expect(result.status).toBe(404);
  expect(reads).toEqual(["eq." + STUB_FAMILY, "eq." + STUB_FAMILY]);
});
test("Integration API derives family from bearer, rejects scope confusion and proxy operations", async () => {
  scopes = ["home:read"];
  const result = await read(new NextRequest(api, { headers: auth }));
  expect(await result.json()).toEqual({ players: [] });
  expect(reads).toEqual(["eq." + STUB_FAMILY]);
  const send = () =>
    write(
      new NextRequest(api, {
        headers: { ...auth, "idempotency-key": "test-key-media" },
        method: "POST",
        body: JSON.stringify({ player_id: player, operation: { kind: "players/cmd/stop" } }),
      }),
    );
  expect((await send()).status).toBe(401);
  scopes = ["home:control"];
  expect((await read(new NextRequest(api, { headers: auth }))).status).toBe(401);
  expect((await send()).status).toBe(400);
  expect(reads).toHaveLength(1);
});

test("discovery, dashboard and bearer reads share a driver but honor opt-in and server identity", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0, path: "/ws" });
  await once(server, "listening");
  const address = server.address();
  if (typeof address === "string" || !address) throw new Error();
  const url = "http://127.0.0.1:" + address.port;
  rows.integration_secrets[0].value = { url, token: "secret_value" };
  const speakers = ["kitchen", "study"].map((name) => ({
    name,
    player_id: name,
    available: true,
    playback_state: "playing",
    current_media: { title: "Music", image_url: "/imageproxy/abc?token=secret_value" },
  }));
  const queueData = speakers.map((p) => ({ queue_id: p.player_id, active: true, items: 2, available: true }));
  server.on("connection", (ws) => {
    ws.send(JSON.stringify({ server_id: "test", schema_version: 101 }));
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      const result =
        msg.command === "auth"
          ? msg.args.token === "secret_value"
          : msg.command === "players/all"
            ? speakers
            : msg.command === "player_queues/all"
              ? queueData
              : null;
      ws.send(JSON.stringify({ message_id: msg.message_id, result }));
    });
  });
  try {
    const discovery = await testConnection(
      new NextRequest(origin + "/music-assistant", {
        headers,
        method: "POST",
        body: JSON.stringify({ url, save: false }),
      }),
    );
    expect(await discovery.json()).toEqual({
      url,
      players: speakers.map((p) => ({ name: p.name, id: p.player_id, server_id: "test" })),
    });
    scopes = ["home:read"];
    const config = { server_id: "test", player_id: "kitchen", mcp: true };
    const base = { driver: "music_assistant", family_id: STUB_FAMILY };
    devices = [
      { ...base, id: player, config, nickname: "Kitchen" },
      {
        ...base,
        id: "other",
        nickname: "Study",
        config: { server_id: "test", player_id: "study", mcp: false },
      },
      { ...base, id: "ha", driver: "home_assistant", config: { entity_id: "media_player.tv" } },
    ];
    const dashboard = await (await states(new NextRequest(origin + "/states", { headers }))).json();
    expect(dashboard.players).toHaveLength(2);
    expect(dashboard.players[0].targets).toEqual([
      { id: "other", name: "Study", group: false, transfer: true },
    ]);
    expect(JSON.stringify(dashboard)).not.toContain("secret_value");
    const assistant = async () => (await read(new NextRequest(api, { headers: auth }))).json();
    const view = await assistant();
    expect(view.players).toHaveLength(1);
    expect(view.players[0]).toMatchObject({ name: "Kitchen", status: "playing", targets: [] });
    expect(view.players[0]).not.toHaveProperty("artworkUrl");
    config.mcp = false;
    expect(await assistant()).toEqual({ players: [] });
    config.mcp = true;
    config.server_id = "different";
    expect(await assistant()).toEqual({ players: [] });
  } finally {
    disconnect(STUB_FAMILY);
    server.close();
  }
});

/** Music Assistant as far as these need it: `on` answers a command, or returns undefined to leave it to the defaults. */
async function musicServer(on: (command: string, args: { token?: string }) => object | undefined = () => undefined) {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0, path: "/ws" });
  await once(server, "listening");
  const address = server.address();
  if (typeof address === "string" || !address) throw new Error();
  server.on("connection", (ws) => {
    ws.send(JSON.stringify({ server_id: "test", schema_version: 101 }));
    ws.on("message", (raw) => {
      const { message_id, command, args } = JSON.parse(raw.toString());
      const defaults: Record<string, unknown> = {
        "players/all": [{ player_id: "kitchen", name: "Kitchen", available: true, playback_state: "playing", supported_features: ["volume_set"] }],
        "player_queues/all": [{ queue_id: "kitchen", active: true, items: 2, available: true }],
      };
      const good = { result: command === "auth" ? args.token === "secret_value" : (defaults[command] ?? null) };
      ws.send(JSON.stringify({ message_id, ...(on(command, args) ?? good) }));
    });
  });
  return { url: "http://127.0.0.1:" + address.port, close: () => server.close() };
}
const kitchen = { driver: "music_assistant", family_id: STUB_FAMILY, id: player, nickname: "Kitchen" };
const connect = (body: object) =>
  testConnection(new NextRequest(origin + "/music-assistant", { method: "POST", headers, body: JSON.stringify(body) }));

test("the settings say why it did not connect, without repeating the address", async () => {
  const warned: string[] = [];
  const warn = console.warn;
  console.warn = (line: string) => void warned.push(line);
  const server = await musicServer((command, args) =>
    command === "auth" && args.token !== "secret_value" ? { error_code: 23, details: "invalid" } : undefined);
  try {
    rows.integration_secrets[0].value = { url: server.url, token: "secret_value" };
    const reason = async (body: object) => {
      const result = await connect({ save: false, ...body });
      return [result.status, (await result.json()).error];
    };
    // The same server, written another way, keeps its saved token.
    expect(await reason({ url: server.url + "/" })).toEqual([200, undefined]);
    expect(await reason({ url: server.url.replace("http://", "") + "/#/home" })).toEqual([200, undefined]);
    expect(await reason({ url: server.url, token: "wrong" })).toEqual([400, "token_refused"]);
    expect(await reason({ url: "http://127.0.0.1:1", token: "x" })).toEqual([400, "unreachable"]);
    expect(await reason({ url: "http://127.0.0.1:1" })).toEqual([400, "token_missing"]);
    expect(await reason({ url: "http://me:hidden@host", token: "x" })).toEqual([400, "address_invalid"]);
    const host = new URL(server.url).host;
    expect(warned).toEqual([
      `[media] Music Assistant at ${host}: token refused`,
      "[media] Music Assistant at 127.0.0.1:1: unreachable",
    ]);
  } finally {
    console.warn = warn;
    server.close();
  }
});
test("an Idempotency-Key is free again when nothing was sent, and kept when the outcome is unknown", async () => {
  scopes = ["home:control"];
  devices = [{ ...kitchen, config: { server_id: "test", player_id: "kitchen", mcp: true } }];
  const inner = globalThis.fetch;
  const key: string[] = [];
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.pathname.endsWith("/integration_idempotency")) key.push(init?.method ?? "GET");
    return inner(input, init);
  };
  const send = async () => {
    key.length = 0;
    const result = await write(new NextRequest(api, {
      headers: { ...auth, "idempotency-key": "test-key-media" },
      method: "POST",
      body: JSON.stringify({ player_id: player, operation: { kind: "setVolume", volume: 0.2 } }),
    }));
    return { status: result.status, code: (await result.json()).code, key: [...key] };
  };
  rows.integration_secrets[0].value = { url: "http://127.0.0.1:1", token: "secret_value" };
  expect(await send()).toEqual({ status: 503, code: "unavailable", key: ["POST", "DELETE"] });
  const server = await musicServer((command) => (command === "players/cmd/volume_set" ? { error_code: 10 } : undefined));
  try {
    rows.integration_secrets[0].value = { url: server.url, token: "secret_value" };
    expect(await send()).toEqual({ status: 502, code: "upstream_unavailable", key: ["POST", "PATCH"] });
  } finally {
    disconnect(STUB_FAMILY);
    server.close();
  }
});
test("assistant access can be switched off for a player whose room is gone", async () => {
  const config = { server_id: "test", player_id: "kitchen", mcp: true, room_id: "c1a0de00-5e55-4000-8000-0000000fa0aa" };
  const inner = globalThis.fetch;
  const written: unknown[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (!url.pathname.endsWith("/media_players")) return inner(input, init);
    if (init?.method === "PATCH") written.push(JSON.parse(String(init.body)));
    return Response.json({ ...kitchen, config });
  };
  const save = (next: object) =>
    change(
      new NextRequest(`${origin}/${player}`, { method: "PATCH", headers, body: JSON.stringify({ family_id: STUB_FAMILY, config: next }) }),
      { params: Promise.resolve({ id: player }) },
    );
  expect((await save({ ...config, mcp: false })).status).toBe(200);
  expect(written).toEqual([{ config: { ...config, mcp: false } }]);
  // A room that is not the family's is still refused.
  expect((await save({ ...config, room_id: "c1a0de00-5e55-4000-8000-0000000fa0bb" })).status).toBe(400);
});
test("a player somebody added a moment ago is a conflict, not a failure", async () => {
  const inner = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.pathname.endsWith("/media_players") && init?.method === "POST")
      return Response.json({ code: "23505", message: "duplicate key" }, { status: 409 });
    return inner(input, init);
  };
  const result = await addPlayer(new NextRequest(origin, {
    method: "POST", headers,
    body: JSON.stringify({ family_id: STUB_FAMILY, driver: "home_assistant", nickname: "TV", config: { entity_id: "media_player.tv" } }),
  }));
  expect(result.status).toBe(409);
});
test("a player says which room it stands in, by name", async () => {
  const room = "c1a0de00-5e55-4000-8000-0000000fa0aa";
  scopes = ["home:read"];
  devices = [{ ...kitchen, config: { server_id: "test", player_id: "kitchen", mcp: true, room_id: room } }];
  const inner = globalThis.fetch;
  globalThis.fetch = async (input, init) =>
    new URL(input instanceof Request ? input.url : input.toString()).pathname.endsWith("/rooms")
      ? Response.json([{ id: room, name: "Upstairs" }])
      : inner(input, init);
  const server = await musicServer();
  try {
    rows.integration_secrets[0].value = { url: server.url, token: "secret_value" };
    const { players } = await (await read(new NextRequest(api, { headers: auth }))).json();
    expect(players[0]).toMatchObject({ name: "Kitchen", room: "Upstairs" });
  } finally {
    disconnect(STUB_FAMILY);
    server.close();
  }
});
