import { requireSettingsUnlock } from "@/lib/settings-pin";
import { validConfig } from "@/plugins/media/server/config";
import { NextRequest, NextResponse } from "next/server";
import { apiError, logApiError } from "@/lib/api-error";
import { createAdminClient } from "@/lib/db/server";
import type { MediaPlayerInsert } from "@/types/database";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { invalidateUsedEntities } from "@/lib/ha/used-entities";
import { familyIdFrom } from "@/lib/family-scope";

export const dynamic = "force-dynamic";

// GET /api/media-players?family_id=X
export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const familyId = familyIdFrom(request);
  if (!familyId) {
    return NextResponse.json({ error: "family_id required" }, { status: 400 });
  }
  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  const db = createAdminClient();
  const { data, error } = await db
    .from("media_players")
    .select("*")
    .eq("family_id", familyId)
    .order("position", { ascending: true });

  if (error) {
    await logApiError("media-players GET", error);
    return apiError("could not load the media players", "internal_error");
  }
  return NextResponse.json({ players: data ?? [] });
}

// POST /api/media-players  body: MediaPlayerInsert
export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const body = (await request.json()) as Partial<MediaPlayerInsert>;
  const familyId = familyIdFrom(request, body);
  if (!familyId) {
    return NextResponse.json({ error: "family_id required" }, { status: 400 });
  }
  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }
  if (!body.nickname || !body.driver) {
    return NextResponse.json(
      { error: "nickname and driver are required" },
      { status: 400 },
    );
  }
  const locked = await requireSettingsUnlock(auth.session);
  if (locked) return locked;
  if (!(await validConfig(familyId, body.driver, body.config))) {
    return NextResponse.json({ error: "invalid player" }, { status: 400 });
  }

  const db = createAdminClient();
  const { data, error } = await db
    .from("media_players")
    .insert({
      family_id: familyId,
      driver: body.driver,
      nickname: body.nickname,
      position: body.position ?? 0,
      config: body.config ?? {},
    })
    .select()
    .single();

  // Two screens in Settings at once: the other one was faster.
  if (error?.code === "23505") {
    return NextResponse.json({ error: "player already added" }, { status: 409 });
  }
  if (error) {
    await logApiError("media-players POST", error);
    return apiError("could not add the media player", "internal_error");
  }
  invalidateUsedEntities(familyId);
  return NextResponse.json({ player: data });
}
