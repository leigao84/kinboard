import { z } from "zod";
import { maConfig } from "../drivers/music-assistant";
import { nativeSocket, speakers } from "./native";
import { rowInFamily } from "@/lib/family-scope";
import { createAdminClient } from "@/lib/db/server";

export async function validConfig(family: string, driver: string, value: unknown, existing?: unknown) {
  if (driver === "home_assistant")
    return z.strictObject({ entity_id: z.string().regex(/^media_player\.[a-z0-9_]+$/) }).safeParse(value)
      .success;
  if (driver !== "music_assistant") return false;
  const config = maConfig.safeParse(value);
  if (!config.success) return false;
  const { room_id, player_id, server_id } = config.data;
  const old = maConfig.safeParse(existing).data;
  // A room deleted since then must not stand in the way of the other settings.
  if (room_id && room_id !== old?.room_id && !(await rowInFamily(createAdminClient(), "rooms", room_id, family)))
    return false;
  if (old && old.player_id === player_id && old.server_id === server_id && (!config.data.mcp || old.mcp))
    return true;
  try {
    const socket = await nativeSocket(family);
    const all = speakers(await socket.players(true));
    return socket.serverId === server_id && all.some((p) => p.player_id === player_id);
  } catch {
    return false;
  }
}
