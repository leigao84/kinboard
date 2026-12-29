import { NextRequest, NextResponse } from "next/server";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { haLastReached } from "@/lib/ha/contact";

export const dynamic = "force-dynamic";

/**
 * GET: when this family's Home Assistant last gave a good answer
 * (lib/ha/contact.ts), for Settings, the diagnostics and the notices that say
 * it does not answer now. Asks Home Assistant nothing.
 */
export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const familyId = request.nextUrl.searchParams.get("family_id");
  if (!familyId) {
    return NextResponse.json({ error: "family_id is required" }, { status: 400 });
  }
  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  const at = await haLastReached(familyId);
  return NextResponse.json({ last_reached: at === null ? null : new Date(at).toISOString() });
}
