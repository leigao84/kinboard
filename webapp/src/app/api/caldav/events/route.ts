import { NextRequest, NextResponse } from "next/server";
import { apiError, logApiError } from "@/lib/api-error";
import { createAdminClient } from "@/lib/db/server";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import {
  createCaldavClient,
  deleteCaldavEvent,
  CaldavAuthError,
  CaldavConflictError,
} from "@/lib/caldav-client";
import { isRecurrenceInstance } from "@/lib/caldav-serialize";
import { sendUnsentCaldavEvent } from "@/lib/caldav-unsent";
import { readEventToSend, type UnsentError } from "@/lib/event-unsent";
import { getCaldavCredentials } from "@/lib/caldav-credentials";
import { familyTimeZone } from "@/lib/family-time";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Write-through to a CalDAV server — the half of discussion #18 that ICS
 * feeds structurally can't do.
 *
 * Mirrors /api/google/events: the client mutates its local row first,
 * then calls here to push. That ordering keeps the UI instant and means a
 * server that's briefly unreachable degrades to "the edit is in Tiedenwerk
 * but not yet on the server" rather than to a lost edit: the row notes it
 * (lib/event-unsent.ts) and the next sync sends it. The difference
 * from the Google route is that failures here are *reported* rather than
 * swallowed — CalDAV servers are self-hosted and often down, so the hooks
 * surface a toast instead of a console.warn nobody reads.
 *
 * CalDAV has no partial update: a PUT replaces the whole resource. So the
 * update path reads the event row rather than trusting the caller to send
 * every field, and writes what was changed into the object the server holds,
 * which carries more than the row does (alarms, guests, the time zone).
 */

// All-day dates are read in the family's zone (familyTimeZone), as the
// outbound feed and the Integration API read them. The server's zone made
// a London family's all-day event two days long on its CalDAV server.

interface CalendarContext {
  familyId: string;
  calendarId: string;
  caldavUrl: string;
  serverUrl: string;
  readOnly: boolean;
}

async function readBody(request: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    return (await request.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Load a calendar and confirm it is CalDAV-backed and writable. */
async function loadCalendar(
  familyId: string,
  calendarId: string,
): Promise<CalendarContext | NextResponse> {
  const db = createAdminClient();

  const { data } = await db
    .from("calendars")
    .select("id, family_id, caldav_url, caldav_server_url, caldav_read_only")
    .eq("id", calendarId)
    .eq("family_id", familyId)
    .maybeSingle();

  if (!data) {
    return NextResponse.json({ error: "Calendar not found" }, { status: 404 });
  }
  if (!data.caldav_url) {
    // Not an error the user caused — the client routes by calendar type,
    // so this means a local-only or Google calendar reached the wrong
    // endpoint. Report it as a no-op rather than a failure.
    return NextResponse.json({ ok: true, skipped: "not-a-caldav-calendar" });
  }
  if (data.caldav_read_only) {
    return NextResponse.json(
      { error: "This calendar is read-only on the server" },
      { status: 403 },
    );
  }

  return {
    familyId,
    calendarId,
    caldavUrl: data.caldav_url,
    serverUrl: data.caldav_server_url ?? data.caldav_url,
    readOnly: false,
  };
}

async function connect(ctx: CalendarContext) {
  const credentials = await getCaldavCredentials(ctx.familyId, ctx.calendarId);
  if (!credentials) {
    throw new CaldavAuthError();
  }
  return createCaldavClient({
    serverUrl: ctx.serverUrl,
    username: credentials.username,
    password: credentials.password,
  });
}

/**
 * Map a thrown CalDAV error onto a status the client can branch on. The
 * server's own answer (or the network library's) goes to the log under the
 * correlation id, not to the client.
 */
async function errorResponse(err: unknown, operation: string): Promise<NextResponse> {
  if (err instanceof CaldavConflictError) {
    return NextResponse.json(
      { error: `CalDAV ${operation} rejected: the event changed on the server since the last sync`, conflict: true },
      { status: 409 },
    );
  }
  if (err instanceof CaldavAuthError) {
    return NextResponse.json({ error: "CalDAV authentication failed — check the username and password" }, { status: 401 });
  }
  await logApiError(`caldav/events ${operation}`, err);
  return apiError(`the CalDAV server did not accept the ${operation}`, "upstream_unavailable");
}

/**
 * Send what the event's row holds and the server has not got yet, creating
 * the event there when it has no identity on the server. The scheduled sync
 * sends the same way what fails here (lib/caldav-unsent.ts).
 */
async function sendToServer(ctx: CalendarContext, eventId: string, operation: "create" | "update"): Promise<NextResponse> {
  const db = createAdminClient();
  try {
    const row = await readEventToSend(db, eventId);
    if (!row) return NextResponse.json({ error: "Event not found" }, { status: 404 });
    const client = await connect(ctx);
    const timeZone = await familyTimeZone(ctx.familyId, db);
    const address = { caldavUrl: ctx.caldavUrl, serverUrl: ctx.serverUrl };
    const result = await sendUnsentCaldavEvent({ db, client, address, timeZone }, row);
    if (result.status === "later") return await errorResponse(result.error, operation);
    if (result.status === "never") {
      return NextResponse.json({ error: NEVER_SENT[result.reason], never_sent: result.reason }, { status: 409 });
    }
    return NextResponse.json({ ok: true, overruled: result.status === "sent" ? result.overruled : [] });
  } catch (err) {
    return errorResponse(err, operation);
  }
}

const NEVER_SENT: Record<UnsentError, string> = {
  recurring: "This is one occurrence of a repeating event — edit the series in your calendar app",
  gone: "The event is no longer on the CalDAV server",
  refused: "The CalDAV server does not accept this change",
};

// POST: push a newly-created Tiedenwerk event to the server.
export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

  const familyId = typeof body.family_id === "string" ? body.family_id : "";
  const eventId = typeof body.event_id === "string" ? body.event_id : "";
  const calendarId = typeof body.calendar_id === "string" ? body.calendar_id : "";

  if (!familyId || !eventId || !calendarId) {
    return NextResponse.json(
      { error: "family_id, event_id and calendar_id are required" },
      { status: 400 },
    );
  }

  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  const ctx = await loadCalendar(familyId, calendarId);
  if (ctx instanceof NextResponse) return ctx;
  const { data: row } = await createAdminClient().from("events").select("id").eq("id", eventId).eq("calendar_id", calendarId).maybeSingle();
  if (!row) return NextResponse.json({ error: "Event not found" }, { status: 404 });
  return sendToServer(ctx, eventId, "create");
}

// PATCH: write the event's current state into its resource.
export async function PATCH(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

  const familyId = typeof body.family_id === "string" ? body.family_id : "";
  const eventId = typeof body.event_id === "string" ? body.event_id : "";

  if (!familyId || !eventId) {
    return NextResponse.json(
      { error: "family_id and event_id are required" },
      { status: 400 },
    );
  }

  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  const db = createAdminClient();
  const { data: row } = await db
    .from("events")
    .select("id, calendar_id")
    .eq("id", eventId)
    .maybeSingle();

  if (!row) {
    return NextResponse.json({ error: "Event not found" }, { status: 404 });
  }

  const ctx = await loadCalendar(familyId, row.calendar_id);
  if (ctx instanceof NextResponse) return ctx;

  return sendToServer(ctx, eventId, "update");
}

// DELETE: remove the resource from the server.
export async function DELETE(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

  const familyId = typeof body.family_id === "string" ? body.family_id : "";
  const eventId = typeof body.event_id === "string" ? body.event_id : "";

  if (!familyId || !eventId) {
    return NextResponse.json(
      { error: "family_id and event_id are required" },
      { status: 400 },
    );
  }

  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  const db = createAdminClient();
  const { data: row } = await db
    .from("events")
    .select("id, calendar_id, google_event_id, caldav_href, caldav_etag")
    .eq("id", eventId)
    .maybeSingle();

  // Nothing on the server to remove — the local delete stands alone.
  if (!row?.caldav_href) {
    return NextResponse.json({ ok: true, skipped: "no-remote-resource" });
  }

  const ctx = await loadCalendar(familyId, row.calendar_id);
  if (ctx instanceof NextResponse) return ctx;

  if (isRecurrenceInstance(row.google_event_id)) {
    return NextResponse.json(
      {
        error:
          "This is one occurrence of a repeating event — delete the series in your calendar app",
        recurring: true,
      },
      { status: 409 },
    );
  }

  try {
    const client = await connect(ctx);
    await deleteCaldavEvent(client, ctx, row.caldav_href, row.caldav_etag);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err, "delete");
  }
}
