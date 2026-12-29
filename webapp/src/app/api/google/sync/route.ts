import { NextRequest, NextResponse } from "next/server";
import { google } from "@/lib/google-apis";
import { createAdminClient } from "@/lib/db/server";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { getGoogleOAuth2Client } from "@/lib/google-calendar-auth";
import { reconcileGoogleCalendars } from "@/lib/google-calendar-reconcile";
import { syncGoogleCalendarEvents } from "@/lib/google-calendar-sync";
import { everyCalendarFailed, googleSyncOutcome, saveGoogleSyncStatus } from "@/lib/google-sync-status";

// Every verb here reaches a family's connected Google account with the
// refresh token stored for it, so the family named in the request decides
// whose calendar gets read, written or deleted. It was decided by the caller.

// POST: Sync events from Google Calendar to local database
export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const body = await request.json();
  const { family_id } = body;

  if (!family_id) {
    return NextResponse.json(
      { error: "family_id is required" },
      { status: 400 }
    );
  }

  if (!familyMatchesSession(auth.session, family_id)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  const connection = await getGoogleOAuth2Client(family_id);

  if (connection.status !== "ok") {
    return NextResponse.json(
      { error: "Google Calendar not connected" },
      { status: 401 }
    );
  }

  const { oauth2Client, settings } = connection;
  const db = createAdminClient();
  const enabledCalendars = settings.enabled_calendars || [];
  const mappingRules = settings.mapping_rules || [];

  // Before anything else, and before the early return below: a family that
  // unticked its last calendar is exactly the one with events to remove.
  let reconciled;
  try {
    reconciled = await reconcileGoogleCalendars(db, family_id, settings.enabled_calendars);
  } catch (reconcileError) {
    console.error("Error reconciling Google calendars:", reconcileError);
    return NextResponse.json({ error: "Sync failed" }, { status: 500 });
  }

  if (enabledCalendars.length === 0) {
    // Nothing ticked, so nothing to report as failed (a setting from before
    // unticking cleared it, say). Written only when there is something to clear.
    if (settings.auto_sync_error) await saveGoogleSyncStatus(db, family_id, { failed_calendars: [], auto_sync_error: null });
    return NextResponse.json({
      synced: 0,
      created: 0,
      updated: 0,
      deleted: reconciled.deletedEvents,
      message: "No calendars enabled",
    });
  }

  try {
    const calendar = google.calendar({ version: "v3", auth: oauth2Client });

    // The scheduled sync's own code (lib/google-calendar-sync.ts): every
    // page, events deleted in Google removed here too, cancelled events
    // looked up in this calendar only. This route used to carry a copy that
    // had fallen behind on all three.
    const result = await syncGoogleCalendarEvents({
      db,
      calendar,
      sender: calendar.events,
      familyId: family_id,
      enabledCalendars,
      mappingRules,
      logTag: "google-sync",
    });

    await saveGoogleSyncStatus(db, family_id, googleSyncOutcome(result, enabledCalendars, new Date().toISOString()));

    const failedCalendars = result.failed.map((f) => f.name);
    if (everyCalendarFailed(result, enabledCalendars)) {
      return NextResponse.json({ error: "Sync failed", failed_calendars: failedCalendars }, { status: 502 });
    }

    return NextResponse.json({
      synced: result.synced,
      created: result.created,
      updated: result.updated,
      deleted: reconciled.deletedEvents + result.deleted,
      failed_calendars: failedCalendars,
      message: failedCalendars.length > 0 ? "Some calendars could not be synced" : "Sync completed successfully",
    });
  } catch (err) {
    console.error("Sync error:", err);
    return NextResponse.json(
      { error: "Sync failed" },
      { status: 500 }
    );
  }
}
