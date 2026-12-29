import { NextRequest, NextResponse } from "next/server";
import { requireSession, familyMatchesSession } from "@/lib/require-session";
import { operate } from "@/plugins/media/server/service";
import { action, read } from "@/plugins/media/server/protocol";
import { Denied } from "@/plugins/media/server/native";
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  if (!familyMatchesSession(auth.session, request.nextUrl.searchParams.get("family_id"))) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }
  const parsed = action.or(read).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid request" }, { status: 400 });
  try {
    const result = await operate(auth.session.familyId, (await params).id, parsed.data);
    return NextResponse.json(result.body, { status: result.status });
  } catch (e) {
    return NextResponse.json({ error: "unavailable" }, { status: e instanceof Denied ? 404 : 502 });
  }
}
