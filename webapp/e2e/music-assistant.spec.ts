import { test, expect } from "@playwright/test";
import { WebSocketServer } from "ws";
import { once } from "node:events";
import { MusicSocket, musicError } from "../src/plugins/media/server/socket";
import {
  availableQueues,
  artworkTarget,
  allowedPlayers,
  nativeStates,
  runNative,
  speakers,
  Denied,
  credentials,
  serverOrigin,
} from "../src/plugins/media/server/native";
import { haControl } from "../src/plugins/media/server/service";
import { stateFromHaEntity } from "../src/plugins/media/drivers/home-assistant";
import { action } from "../src/plugins/media/server/protocol";
import { maConfig, stateFromMa } from "../src/plugins/media/drivers/music-assistant";
import type { MediaPlayer } from "../src/types/database";

function row(player_id: string, mcp = true): MediaPlayer {
  return {
    family_id: "family",
    id: "row-" + player_id,
    nickname: player_id,
    driver: "music_assistant",
    config: { player_id, mcp, server_id: "test" },
    position: 0,
    created_at: "",
    updated_at: "",
  };
}
const left = {
  player_id: "left",
  name: "Left",
  available: true,
  playback_state: "playing",
  volume_level: 37,
  supported_features: ["volume_set", "seek", "pause"],
  current_media: {
    title: "Title",
    artist: "Artist",
    duration: 90,
    image_url: "/imageproxy/private?token=hidden",
    elapsed_time: 12,
    elapsed_time_last_updated: 1700000000,
  },
  // Counted from the start of the stream: starts over at every jump in the song.
  elapsed_time: 2,
  elapsed_time_last_updated: 1700000009,
  can_group_with: ["right"],
};
const right = { player_id: "right", available: true, name: "Right" };
const rows = [row("left"), row("right")];
const queues = availableQueues([
  { queue_id: "left", active: true, available: true, items: 3 },
  { queue_id: "right", active: false, available: true, items: 0 },
]);
const devices = nativeStates(allowedPlayers(rows, speakers([left, right]), true), queues);

test("same player contract for MA and HA, with dynamic controls and opaque artwork", () => {
  const ha = stateFromHaEntity({
    entity_id: "media_player.left",
    domain: "media_player",
    name: "Left",
    state: "playing",
    last_changed: "",
    attributes: { media_title: "Title", volume_level: 0.37, supported_features: 5 },
  });
  for (const state of [ha, devices[0].state]) {
    expect(state).toMatchObject({ status: "playing", title: "Title", volume: 0.37 });
    expect(state.capabilities).toEqual(expect.arrayContaining(["volume", "transport"]));
    expect(state.capabilities).not.toContain("mute");
  }
  expect(devices[0].state).toMatchObject({
    position: 12,
    duration: 90,
    positionUpdatedAt: "2023-11-14T22:13:20.000Z",
  });
  expect(JSON.stringify(devices[0].state)).not.toContain("hidden");
  expect(devices[1].state.capabilities).not.toContain("volume");
  expect(haControl({ kind: "setVolume", volume: 0.37 })).toMatchObject({
    service: "volume_set",
    data: { volume_level: 0.37 },
  });
  expect(() => haControl({ kind: "group", target: "row-right" })).toThrow(Denied);
});
test("MCP denies unshared, indirect, unknown and reverse-linked group members", () => {
  const all = speakers([
    { ...left, group_members: ["right"] },
    { ...right, static_group_members: ["third"] },
    { ...right, player_id: "third" },
  ]);
  expect(allowedPlayers([...rows, row("third", false)], all, true)).toHaveLength(0);
  expect(allowedPlayers([...rows, row("third", false)], all, false)).toHaveLength(3);
  expect(allowedPlayers(rows, all, true)).toHaveLength(0);
  expect(
    allowedPlayers([row("right")], speakers([{ ...left, group_members: ["right"] }, right]), true),
  ).toHaveLength(0);
});
test("configuration and operation schemas reject secret fields and arbitrary proxy calls", () => {
  expect(maConfig.safeParse({ player_id: "a", token: "private" }).success).toBe(false);
  for (const url of ["ftp://host", "http://name:pw@host", "http://host/?next=x", "http://host/path"])
    expect(credentials.safeParse({ url, token: "x" }).success).toBe(false);
  for (const payload of [
    { kind: "players/all" },
    { kind: "play", player_id: "other" },
    { kind: "setVolume", volume: 1.1 },
    { kind: "move", item: "x", shift: 10000 },
  ])
    expect(action.safeParse(payload).success).toBe(false);
});
test("MA WebSocket authenticates, resyncs on events and reconnects without replay", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0, path: "/ws" });
  await once(server, "listening");
  const address = server.address();
  if (typeof address === "string" || !address) throw new Error();
  const socket = new MusicSocket({ url: "http://127.0.0.1:" + address.port, token: "private" });
  const calls: { command: string; args: Record<string, unknown> }[] = [];
  let revision = 0;
  server.on("connection", (ws) => {
    ws.send(JSON.stringify({ server_id: "test", schema_version: 101 }));
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      calls.push(msg);
      const { message_id, command, args } = msg;
      if (command === "players/cmd/stop") {
        ws.terminate();
        return;
      }
      const result =
        command === "auth"
          ? args.token === "private"
          : command === "players/all"
            ? [{ ...left, volume_level: revision }, right]
            : command === "player_queues/all"
              ? [...queues.values()]
              : command === "music/search"
                ? {
                    tracks: [
                      {
                        uri: "library://track/123",
                        name: "Song",
                        media_type: "track",
                        metadata: { images: [{ proxy_id: "cover1" }] },
                      },
                      { uri: "http://bad", name: "bad", media_type: "track" },
                    ],
                  }
                : command === "player_queues/items"
                  ? [{ queue_item_id: "abc", name: "Song", streamdetails: { token: "private" } }]
                  : null;
      ws.send(JSON.stringify({ message_id, result }));
    });
  });
  try {
    const get = async () => speakers(await socket.players())[0].volume_level;
    expect(await get()).toBe(0);
    expect(availableQueues(await socket.queues()).size).toBe(2);
    expect(calls[0].command).toBe("auth");
    const noQueue = nativeStates(allowedPlayers(rows, speakers([left, right]), true), new Map());
    expect(noQueue[0].state.capabilities).not.toContain("queue");
    expect(noQueue[0].state.capabilities).not.toContain("transfer");
    revision++;
    for (const client of server.clients)
      client.send(JSON.stringify({ event: "player_updated", object_id: "left" }));
    await expect.poll(get).toBe(1);
    const run = (op: Parameters<typeof runNative>[4], family = "family") =>
      runNative(socket, family, devices, "row-left", op);
    const search = await run({ kind: "browse", query: "Song" });
    if (!("nodes" in search) || !search.nodes) throw new Error();
    expect(search.nodes).toHaveLength(1);
    const thumb = search.nodes[0].artworkUrl!;
    expect(artworkTarget(socket, "family", "row-left", devices[0].p, thumb).pathname).toBe(
      "/imageproxy/cover1",
    );
    expect(() => artworkTarget(socket, "family", "row-right", devices[0].p, thumb)).toThrow(Denied);
    expect(() => artworkTarget(socket, "family", "row-left", devices[0].p, "/imageproxy/other")).toThrow(
      Denied,
    );
    const item = search.nodes[0].id;
    await expect(run({ kind: "add", item }, "other")).rejects.toThrow(Denied);
    await expect(run({ kind: "add", item: "http://internal/" })).rejects.toThrow(Denied);
    await run({ kind: "add", item });
    expect(calls.at(-1)).toMatchObject({
      command: "player_queues/play_media",
      args: { queue_id: "left", media: "library://track/123", option: "add" },
    });
    expect(await run({ kind: "queue" })).toEqual({
      items: [{ queue_item_id: "abc", name: "Song", artist: undefined, current: false, locked: false }],
      remaining: 2,
    });
    await run({ kind: "move", item: "abc", shift: -1 });
    expect(calls.at(-1)?.args).toEqual({ queue_id: "left", queue_item_id: "abc", pos_shift: -1 });
    await run({ kind: "group", target: "row-right" });
    expect(calls.at(-1)?.args).toEqual({ player_id: "right", target_player: "left" });
    await run({ kind: "transfer", target: "row-right" });
    expect(calls.at(-1)?.args).toMatchObject({ source_queue_id: "left", target_queue_id: "right" });
    const before = calls.length;
    for (const kind of ["group", "transfer"] as const) {
      await expect(run({ kind, target: "foreign" })).rejects.toThrow(Denied);
      const restricted = nativeStates(
        allowedPlayers([row("left"), row("right", false)], speakers([left, right]), true),
        queues,
      );
      await expect(
        runNative(socket, "family", restricted, "row-left", { kind, target: "row-right" }),
      ).rejects.toThrow(Denied);
    }
    expect(calls).toHaveLength(before);
    revision++;
    await expect(run({ kind: "stop" })).rejects.toThrow("unavailable");
    await expect.poll(() => calls.filter((c) => c.command === "auth").length).toBe(2);
    expect(await get()).toBe(2);
    expect(calls.filter((c) => c.command === "players/cmd/stop")).toHaveLength(1);
  } finally {
    socket.close();
    server.close();
  }
});

const speaker = (player_id: string, more: object = {}) => ({ player_id, name: player_id, available: true, ...more });
const ids = (list: ReturnType<typeof allowedPlayers>) => list.map((d) => d.p.player_id);

test("a group nobody chose blocks its members only while they play in it", () => {
  const house = (more: object = {}) =>
    speaker("house", { type: "group", group_members: ["left", "right"], static_group_members: ["left", "right"], ...more });
  const idle = speakers([house({ playback_state: "idle" }), speaker("left"), speaker("right")]);
  for (const assistant of [true, false]) {
    const list = allowedPlayers(rows, idle, assistant);
    expect(ids(list)).toEqual(["left", "right"]);
    expect(list.map((d) => d.partial)).toEqual([false, false]);
  }
  for (const all of [
    [house({ playback_state: "playing" }), speaker("left"), speaker("right")],
    [house(), speaker("left", { active_group: "house" }), speaker("right", { synced_to: "house" })],
  ])
    expect(allowedPlayers(rows, speakers(all), true)).toHaveLength(0);
  // The group itself moves every member, so it needs them all, idle or not.
  expect(ids(allowedPlayers([row("house"), row("left")], idle, true))).toEqual(["left"]);
  expect(ids(allowedPlayers([row("house"), ...rows], idle, true))).toEqual(["house", "left", "right"]);
});
test("the family's own screens keep a speaker whose group reaches past the chosen ones", async () => {
  const media = { title: "Song", duration: 90, elapsed_time: 5 };
  const all = speakers([
    speaker("left", { playback_state: "playing", current_media: media, supported_features: ["volume_set", "power", "seek"], group_members: ["left", "bath"] }),
    speaker("bath", { playback_state: "playing", current_media: media, synced_to: "left", supported_features: ["volume_set"] }),
    speaker("right", { supported_features: ["volume_set"] }),
  ]);
  const both = availableQueues(["left", "right"].map((queue_id) => ({ queue_id, active: true, available: true, items: 2 })));
  const leader = nativeStates(allowedPlayers(rows, all, false), both);
  expect(leader[0].state).toMatchObject({ status: "playing", title: "Song", partialGroup: true });
  expect(leader[0].state.capabilities.sort()).toEqual(["next", "previous", "seek", "stop", "transport", "volume"]);
  expect(leader[1].state.partialGroup).toBeUndefined();
  expect(leader[1].state.targets).toEqual([]);
  // Its leader has no card, so the member can be paused and can leave.
  const member = nativeStates(allowedPlayers([row("bath")], all, false), both);
  expect(member[0].state.capabilities.sort()).toEqual(["stop", "transport", "ungroup", "volume"]);
  const nobody = { call: () => Promise.reject(new Error("must not be sent")) } as unknown as MusicSocket;
  await expect(runNative(nobody, "family", leader, "row-left", { kind: "clear" })).rejects.toThrow(Denied);
  expect(allowedPlayers(rows, all, true).map((d) => d.p.player_id)).toEqual(["right"]);
});
test("the time is the song's, and a player that is off or idle shows none", () => {
  const playing = speakers([{ ...left, elapsed_time: 0.9, current_media: { ...left.current_media, elapsed_time: 60.9 } }])[0];
  expect(stateFromMa(playing).position).toBe(60.9);
  const older = speakers([{ ...left, current_media: { title: "Title", duration: 90 } }])[0];
  expect(stateFromMa(older).position).toBe(2);
  const off = stateFromMa(speakers([{ ...left, powered: false }])[0], [], "/ma/x");
  expect(off.status).toBe("off");
  for (const key of ["title", "artist", "artworkUrl", "position", "duration"] as const) expect(off[key]).toBeUndefined();
  const idle = stateFromMa(speakers([{ ...left, playback_state: "idle" }])[0]);
  expect(idle).toMatchObject({ title: "Title", position: undefined, duration: undefined });
  expect(idle.capabilities).not.toContain("seek");
});
test("a cover comes from the configured server, whatever address the image names", () => {
  const socket = { config: { url: "http://10.0.0.5:8095", token: "t" }, serverId: "test" } as unknown as MusicSocket;
  const cover = (image_url: string) => {
    const p = speakers([{ ...left, current_media: { ...left.current_media, image_url } }])[0];
    const [device] = nativeStates(allowedPlayers(rows, [p], false), queues);
    return { src: device.state.artworkUrl, p };
  };
  for (const url of ["http://172.20.0.2:8095/imageproxy/abc?size=512&fmt=jpg", "https://music.example/ma/imageproxy/abc", "/imageproxy/abc"]) {
    const { src, p } = cover(url);
    expect(artworkTarget(socket, "family", "row-left", p, src!).href).toBe("http://10.0.0.5:8095/imageproxy/abc?size=512");
  }
  for (const url of ["http://evil.example/cover.jpg", "http://evil.example/imageproxy?path=http://evil.example/x", "http://a/imageproxy/../info"])
    expect(cover(url).src).toBeUndefined();
});
test("an address is taken as people type it, and never with a login in it", () => {
  for (const typed of ["music.local:8095", " http://music.local:8095/ ", "http://music.local:8095/#/home"])
    expect(serverOrigin(typed)).toBe("http://music.local:8095");
  expect(serverOrigin("https://music.example/x?y")).toBe("https://music.example");
  for (const typed of ["ftp://host", "http://name:pw@host", "name:pw@host", "http://", "file:///etc", "javascript:alert(1)"])
    expect(serverOrigin(typed), typed).toBeUndefined();
});
test("the queue starts at the song that plays and says which entries stay put", async () => {
  const asked: object[] = [];
  const socket = {
    call: async (_: string, args: { offset: number }) => {
      asked.push(args);
      return [120, 121, 122].map((n) => ({
        queue_item_id: "q" + n,
        name: "Band - Song " + n,
        media_item: n === 122 ? null : { name: "Song " + n, artists: [{ name: "Band" }] },
      }));
    },
  } as unknown as MusicSocket;
  const at = (more: object) =>
    nativeStates(
      allowedPlayers(rows, speakers([left, right]), false),
      availableQueues([{ queue_id: "left", active: true, available: true, items: 136, current_index: 120, last_locked_index: 121, ...more }]),
    );
  const read = await runNative(socket, "family", at({}), "row-left", { kind: "queue" });
  expect(asked[0]).toMatchObject({ offset: 120 });
  expect(read).toEqual({
    items: [
      { queue_item_id: "q120", name: "Song 120", artist: "Band", current: true, locked: true },
      { queue_item_id: "q121", name: "Song 121", artist: "Band", current: false, locked: true },
      { queue_item_id: "q122", name: "Band - Song 122", artist: undefined, current: false, locked: false },
    ],
    remaining: 13,
  });
  // Played to its end, it starts over from the first entry.
  await runNative(socket, "family", at({ ended: true }), "row-left", { kind: "queue" });
  expect(asked[1]).toMatchObject({ offset: 0 });
});
test("a slow command is waited for, and one that never answers takes nothing else with it", async () => {
  test.setTimeout(60_000);
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0, path: "/ws" });
  await once(server, "listening");
  const address = server.address();
  if (typeof address === "string" || !address) throw new Error();
  let connections = 0;
  server.on("connection", (ws) => {
    connections++;
    ws.send(JSON.stringify({ server_id: "test", schema_version: 101 }));
    ws.on("message", (raw) => {
      const { message_id, command, args } = JSON.parse(raw.toString());
      const answer = () => ws.send(JSON.stringify({ message_id, result: command === "auth" ? true : [] }));
      if (command === "player_queues/play_media") setTimeout(answer, 5500);
      else if (command === "player_queues/items" && args.silent) return;
      else if (command === "players/cmd/volume_set") ws.send(JSON.stringify({ message_id, error_code: 10 }));
      else answer();
    });
  });
  const socket = new MusicSocket({ url: "http://127.0.0.1:" + address.port, token: "private" });
  try {
    await socket.players();
    const slow = socket.call("player_queues/play_media");
    const lost = socket.call("player_queues/items", { silent: true }).catch(musicError);
    await expect(slow).resolves.toEqual([]);
    expect(await lost).toMatchObject({ failure: "timeout", sent: true });
    expect(connections).toBe(1);
    expect(await socket.call("players/cmd/volume_set").catch(musicError)).toMatchObject({ failure: "refused", sent: true });
    socket.close();
    expect(await socket.call("players/cmd/play").catch(musicError)).toMatchObject({ failure: "unreachable", sent: false });
  } finally {
    socket.close();
    server.close();
  }
});
test("a connection that answers nothing, not even a ping, is replaced", async () => {
  test.setTimeout(60_000);
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0, path: "/ws", autoPong: false });
  await once(server, "listening");
  const address = server.address();
  if (typeof address === "string" || !address) throw new Error();
  let connections = 0;
  server.on("connection", (ws) => {
    const frozen = ++connections === 1;
    ws.send(JSON.stringify({ server_id: "test", schema_version: 101 }));
    ws.on("message", (raw) => {
      const { message_id, command } = JSON.parse(raw.toString());
      if (command === "auth" || !frozen) ws.send(JSON.stringify({ message_id, result: command === "auth" ? true : [] }));
    });
  });
  const socket = new MusicSocket({ url: "http://127.0.0.1:" + address.port, token: "private" });
  try {
    expect(await socket.players().catch(musicError)).toMatchObject({ failure: "timeout" });
    await expect.poll(() => connections, { timeout: 15_000 }).toBe(2);
    expect(await socket.players()).toEqual([]);
  } finally {
    socket.close();
    server.close();
  }
});
