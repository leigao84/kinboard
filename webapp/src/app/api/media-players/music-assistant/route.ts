import { NextRequest, NextResponse } from "next/server";
import { requireSession, familyMatchesSession } from "@/lib/require-session";
import { requireSettingsUnlock } from "@/lib/settings-pin";
import { getStoredSecrets, upsertSecrets, deleteSecrets } from "@/lib/integration-secrets";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { MusicSocket, disconnect, musicError } from "@/plugins/media/server/socket";
import { credentials, serverOrigin, speakers } from "@/plugins/media/server/native";
import { z } from "zod";
const key = SETTINGS_KEYS.musicAssistant;
const input = z.strictObject({
  url: z.string().max(2048),
  token: credentials.shape.token.optional(),
  save: z.boolean(),
});
type Reason = "address_invalid" | "token_missing" | "token_refused" | "unreachable" | "invalid_request";
/** The reason alone: the typed address may hold a login. */
const refuse = (error: Reason) => NextResponse.json({ error }, { status: 400 });

async function settings(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  if (!familyMatchesSession(auth.session, request.nextUrl.searchParams.get("family_id"))) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }
  const locked = await requireSettingsUnlock(auth.session);
  if (locked) return locked;
  const family = auth.session.familyId;
  try {
    if (request.method === "DELETE") {
      await deleteSecrets(family, key);
      disconnect(family);
      return NextResponse.json({ ok: true });
    }
    const saved = credentials.safeParse(await getStoredSecrets(family, key)).data;
    if (request.method === "GET") return NextResponse.json({ url: saved?.url ?? "" });
    const parsed = input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return refuse("invalid_request");
    const url = serverOrigin(parsed.data.url);
    if (!url) return refuse("address_invalid");
    // A saved token must never follow a change of destination.
    const token = parsed.data.token ?? (saved && url === new URL(saved.url).origin ? saved.token : undefined);
    if (!token) return refuse("token_missing");
    const config = credentials.parse({ url, token });
    const socket = new MusicSocket(config);
    try {
      const found = await socket.players().catch((e) => {
        if (musicError(e)) return musicError(e)!.failure;
        throw e;
      });
      if (typeof found === "string") return refuse(found === "token_refused" ? found : "unreachable");
      const players = speakers(found).map((p) => ({ id: p.player_id, name: p.name, server_id: socket.serverId }));
      if (parsed.data.save) {
        await upsertSecrets(family, key, config);
        disconnect(family);
      }
      return NextResponse.json({ players, url: config.url });
    } finally {
      socket.close();
    }
  } catch (e) {
    console.error("[media] Music Assistant settings:", e instanceof Error ? e.name : "error");
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
export { settings as GET, settings as POST, settings as DELETE };
