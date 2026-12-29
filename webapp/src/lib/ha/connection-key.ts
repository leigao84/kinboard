import { createHash } from "node:crypto";

/** Stands for one address and token, so that nothing read with the old ones is taken for the new ones. */
export function connectionKey(url: string, token: string): string {
  return createHash("sha256").update(`${url}\n${token}`).digest("hex").slice(0, 16);
}
