import { z } from "zod";
export const player_id = z.uuid();
export const item = z.string().min(1).max(2048);
export const query = z.string().trim().min(1).max(150);
export const categories = z.enum(["tracks", "albums", "artists", "playlists", "radios"]);
export const browse = z.strictObject({
  kind: z.literal("browse"),
  category: categories.optional(),
  favorite: z.boolean().optional(),
  query: query.optional(),
  offset: z.int().min(0).max(100000).optional(),
});
export const control = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.enum(["play", "pause", "stop", "next", "previous", "playPause"]) }),
  z.strictObject({ kind: z.literal("setVolume"), volume: z.number().min(0).max(1) }),
  z.strictObject({ kind: z.literal("setMuted"), muted: z.boolean() }),
  z.strictObject({ kind: z.literal("power"), on: z.boolean() }),
  z.strictObject({ kind: z.literal("seek"), position: z.number().min(0).max(86400) }),
]);
export const queue = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("clear") }),
  z.strictObject({ kind: z.literal("remove"), item }),
  z.strictObject({ kind: z.literal("move"), item, shift: z.int().min(-100).max(100) }),
  z.strictObject({ kind: z.literal("add"), item }),
]);
export const action = z.union([
  control,
  queue,
  z.strictObject({ kind: z.literal("playMedia"), contentId: item, contentType: z.string().max(64) }),
  z.strictObject({ kind: z.enum(["transfer", "group"]), target: player_id }),
  z.strictObject({ kind: z.literal("ungroup") }),
]);
export const read = z.union([browse, z.strictObject({ kind: z.literal("queue") })]);
export type Operation = z.infer<typeof action> | z.infer<typeof read>;
