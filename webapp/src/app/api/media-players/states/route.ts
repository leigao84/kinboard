import { NextRequest, NextResponse } from "next/server";
import { requireSession, familyMatchesSession } from "@/lib/require-session";
import { listPlayers } from "@/plugins/media/server/service";
export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  if (!familyMatchesSession(auth.session, request.nextUrl.searchParams.get("family_id"))) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }
  return NextResponse.json(await listPlayers(auth.session.familyId, false));
}
