import { NextRequest, NextResponse } from "next/server";
import { requireSession, familyMatchesSession } from "@/lib/require-session";
import { operate } from "@/plugins/media/server/service";
import { action, read, screen } from "@/plugins/media/server/protocol";
import { Denied } from "@/plugins/media/server/native";
import { musicError } from "@/plugins/media/server/socket";
import type { MediaFailure } from "@/plugins/media/types";

/** Music Assistant's own numbers for the reasons a screen has a sentence for. */
const REFUSED: Record<number, [MediaFailure, number]> = {
  2: ["not_found", 409],
  22: ["not_allowed", 403],
};
function failure(e: unknown, kind: string): [MediaFailure, number] {
  if (e instanceof Denied) return ["unavailable", 404];
  const code = musicError(e)?.code;
  if (kind === "favoritePlaying" && code === 11) return ["song_unknown", 409];
  return REFUSED[code ?? 0] ?? ["unavailable", 502];
}
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  if (!familyMatchesSession(auth.session, request.nextUrl.searchParams.get("family_id"))) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }
  const parsed = action.or(read).or(screen).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid request" }, { status: 400 });
  try {
    const result = await operate(auth.session.familyId, (await params).id, parsed.data);
    return NextResponse.json(result.body, { status: result.status });
  } catch (e) {
    const [error, status] = failure(e, parsed.data.kind);
    return NextResponse.json({ error }, { status });
  }
}
