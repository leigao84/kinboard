import { createHmac } from "node:crypto";
import { z } from "zod";
import { Denied } from "./errors";
import type { MusicSocket } from "./socket";

// Only accept provider items actually returned to this household by MA.
// Never pass a user-supplied URL, filesystem path or command through.
// An item of a music folder has its path in there, with spaces.
const shape = /^(?!https?:|file:|url:)([\w.-]+):\/\/(track|album|artist|playlist|radio|podcast|audiobook)\/([^\x00-\x1f\x7f]+)$/i;
/** Its handle has to fit what protocol.ts takes back. */
export const uri = z.string().regex(shape).refine((value) => Buffer.byteLength(value) <= 1500);

/** A signed handle of something the family's Music Assistant returned, good for this family and server only. */
export function handle(socket: MusicSocket, family: string, value: string) {
  const signature = createHmac("sha256", socket.config.token)
    .update(JSON.stringify([family, socket.config.url, socket.serverId, value]))
    .digest("base64url");
  return signature + "." + Buffer.from(value).toString("base64url");
}
function valueOf(socket: MusicSocket, family: string, key: string) {
  const value = Buffer.from(key.slice(44), "base64url").toString();
  if (handle(socket, family, value) !== key) throw new Denied();
  return value;
}
/** What a screen sent back, taken apart the way Music Assistant reads it. */
export function itemOf(socket: MusicSocket, family: string, key: string) {
  const parts = shape.exec(uri.safeParse(valueOf(socket, family, key)).data ?? "");
  if (!parts) throw new Denied();
  return {
    uri: parts[0],
    type: parts[2].toLowerCase(),
    at: { item_id: parts[3], provider_instance_id_or_domain: parts[1] },
  };
}

const proxyId = z.string().regex(/^[A-Za-z0-9_-]{1,256}$/);
const image = z.object({ proxy_id: proxyId, type: z.string().nullish() });
const images = z.object({ images: z.array(z.unknown()) });
/** The cover among these: single images, or metadata with a list of them. */
export function thumbOf(socket: MusicSocket, family: string, rowId: string, ...sources: unknown[]) {
  for (const source of sources) {
    const list = (images.safeParse(source).data?.images ?? [source]).flatMap((raw) => image.safeParse(raw).data ?? []);
    const found = list.find((one) => one.type === "thumb") ?? list[0];
    if (found) return "/ma/thumb/" + handle(socket, family + ":" + rowId, found.proxy_id);
  }
}
/** The image proxy's id in a picture's address, which is good for one player only. */
export function pictureOf(socket: MusicSocket, family: string, rowId: string, key: string) {
  const id = valueOf(socket, family + ":" + rowId, key);
  if (!proxyId.safeParse(id).success) throw new Denied();
  return id;
}
