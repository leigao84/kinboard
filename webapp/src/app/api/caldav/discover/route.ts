import { NextRequest, NextResponse } from "next/server";
import {
  discoverCaldavCalendars,
  CaldavAuthError,
  type DiscoveredCaldavCalendar,
} from "@/lib/caldav-client";
import { hitLimit } from "@/lib/rate-limit";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { fetchErrorForLog } from "@/lib/safe-fetch";
import { requireSettingsUnlock } from "@/lib/settings-pin";

// tsdav reaches for Node's http/https stack through its fetch shim, and
// discovery is inherently per-request — same constraints as the ICS routes.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Probe a CalDAV server and list the calendars its principal can see.
 *
 * Backs the "Connect" step of /settings/caldav: the user types a server
 * URL and credentials, we walk current-user-principal → calendar-home-set
 * and hand back the collections so they can pick which ones to add.
 *
 * The credentials in the request body are used for this one round-trip
 * and deliberately not persisted — they're only stored once the user
 * actually adds a calendar (POST /api/caldav/calendars). A stored
 * password is never used here: the server address comes from the request,
 * so the password for it has to come with it.
 *
 * Auth model: a device session for the family in the body, the settings PIN
 * like adding a calendar, and the limit the other connection tests share.
 */
export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const familyId = typeof body.family_id === "string" ? body.family_id : "";
  const serverUrl = typeof body.server_url === "string" ? body.server_url.trim() : "";
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!familyId) {
    return NextResponse.json(
      { ok: false, error: "family_id is required" },
      { status: 400 },
    );
  }

  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ ok: false, error: "not authenticated" }, { status: 401 });
  }
  const locked = await requireSettingsUnlock(auth.session);
  if (locked) return locked;
  if (hitLimit(`connection-test:${familyId}`, 20, 60_000).limited) {
    return NextResponse.json({ ok: false, error: "Too many tests", reason: "rate_limited" }, { status: 429 });
  }
  if (!serverUrl || !username) {
    return NextResponse.json(
      { ok: false, error: "server_url and username are required" },
      { status: 400 },
    );
  }

  if (!password) {
    return NextResponse.json(
      { ok: false, error: "password is required" },
      { status: 400 },
    );
  }

  let calendars: DiscoveredCaldavCalendar[];
  try {
    calendars = await discoverCaldavCalendars({ serverUrl, username, password });
  } catch (err) {
    const reason = discoveryFailure(err);
    // Without the error's own text: the client's repeats the address.
    console.warn(`[caldav-discover] Discovery failed (${reason}): ${fetchErrorForLog(err)}`);
    // `reason` is what the settings page shows a translated sentence for.
    return NextResponse.json({ ok: false, reason }, { status: 200 });
  }

  return NextResponse.json({ ok: true, calendars });
}

/**
 * Which failure it was, so the page can say whether the host or the password
 * is wrong.
 */
type DiscoveryFailure = "auth" | "not_found" | "dns" | "refused" | "tls" | "timeout" | "unknown";

function discoveryFailure(err: unknown): DiscoveryFailure {
  if (err instanceof CaldavAuthError) return "auth";

  // Node's fetch only says "fetch failed"; which failure it was is the cause's
  // code. Not the cause's message: that one repeats the address, and a port
  // 40123 or a host "cloud404" would read as a status.
  const code = err instanceof Error ? (err.cause as { code?: unknown } | undefined)?.code : undefined;
  const raw = typeof code === "string" ? code : err instanceof Error ? err.message : String(err);

  if (/401|unauthor/i.test(raw)) return "auth";
  if (/404/.test(raw)) return "not_found";
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(raw)) return "dns";
  if (/ECONNREFUSED/i.test(raw)) return "refused";
  if (/cert|self.signed|UNABLE_TO_VERIFY/i.test(raw)) return "tls";
  if (/abort|timeout|ETIMEDOUT/i.test(raw)) return "timeout";
  return "unknown";
}
