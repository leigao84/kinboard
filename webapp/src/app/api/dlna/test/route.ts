import { NextRequest, NextResponse } from "next/server";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { describeServer } from "@/lib/dlna-client";
import { hitLimit } from "@/lib/rate-limit";
import { fetchErrorForLog } from "@/lib/safe-fetch";
import { requireSettingsUnlock } from "@/lib/settings-pin";

/**
 * Check a DLNA description URL and report what is behind it.
 *
 * The settings page calls this before saving, so an owner learns "that is a
 * printer, not a media server" while they still have the field open rather
 * than from an empty screensaver three hours later. Behind the settings PIN
 * like saving it is.
 */
export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => ({}))) as {
    family_id?: string;
    description_url?: string;
  };
  const familyId = body.family_id;
  const descriptionUrl = body.description_url?.trim();

  if (!familyId || !descriptionUrl) {
    return NextResponse.json(
      { error: "family_id and description_url are required" },
      { status: 400 },
    );
  }
  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }
  const locked = await requireSettingsUnlock(auth.session);
  if (locked) return locked;
  if (hitLimit(`connection-test:${familyId}`, 20, 60_000).limited) {
    return NextResponse.json({ error: "Too many tests" }, { status: 429 });
  }

  try {
    const server = await describeServer(descriptionUrl);
    return NextResponse.json({ ok: true, ...server });
  } catch (e) {
    // The reason ("no ContentDirectory service", "returned 404") is in this
    // server's log; the page says the server could not be reached.
    const own = e instanceof Error && e.message.startsWith("dlna: ");
    console.warn(`[dlna test] ${own ? e.message : fetchErrorForLog(e)}`);
    return NextResponse.json({ ok: false }, { status: 200 });
  }
}
