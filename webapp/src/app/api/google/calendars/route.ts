import { NextRequest, NextResponse } from "next/server";
import { google } from "@/lib/google-apis";
import { createAdminClient } from "@/lib/db/server";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { requireSettingsUnlock } from "@/lib/settings-pin";
import { getGoogleOAuth2Client } from "@/lib/google-calendar-auth";
import { reconcileGoogleCalendars } from "@/lib/google-calendar-reconcile";
import { withoutUntickedFailures } from "@/lib/google-sync-status";
import { withSettingLock } from "@/lib/setting-lock";

// Every verb here reaches a family's connected Google account with the
// refresh token stored for it, so the family named in the request decides
// whose calendar gets read, written or deleted. It was decided by the caller.

// GET: Fetch list of calendars
export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const searchParams = request.nextUrl.searchParams;
  const familyId = searchParams.get("family_id");

  if (!familyId) {
    return NextResponse.json(
      { error: "family_id is required" },
      { status: 400 }
    );
  }

  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  const connection = await getGoogleOAuth2Client(familyId);

  if (connection.status !== "ok") {
    return NextResponse.json(
      { error: "Google Calendar not connected" },
      { status: 401 }
    );
  }

  try {
    const calendar = google.calendar({ version: "v3", auth: connection.oauth2Client });

    const { data } = await calendar.calendarList.list();

    const calendars = (data.items || []).map((cal) => ({
      id: cal.id,
      name: cal.summary,
      color: cal.backgroundColor,
      primary: cal.primary || false,
      accessRole: cal.accessRole,
    }));

    return NextResponse.json({ calendars });
  } catch (err) {
    console.error("Error fetching calendars:", err);
    return NextResponse.json(
      { error: "Failed to fetch calendars" },
      { status: 500 }
    );
  }
}

// POST: Update enabled calendars. Behind the settings PIN, as the same
// setting is through PUT /api/settings.
export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  const locked = await requireSettingsUnlock(auth.session);
  if (locked) return locked;

  const body = await request.json();
  const { family_id, enabled_calendars } = body;

  if (!family_id || !Array.isArray(enabled_calendars)) {
    return NextResponse.json(
      { error: "family_id and enabled_calendars are required" },
      { status: 400 }
    );
  }

  if (!familyMatchesSession(auth.session, family_id)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  const db = createAdminClient();

  // One at a time with the status a running sync writes to the same value.
  const saved = await withSettingLock(family_id, "google_calendar", async () => {
    const { data: settings } = await db
      .from("settings")
      .select("value")
      .eq("family_id", family_id)
      .eq("key", "google_calendar")
      .single();
    if (!settings?.value) return "not_connected";

    const { error } = await db
      .from("settings")
      .update({
        value: withoutUntickedFailures({
          ...(settings.value as object),
          enabled_calendars,
        }),
        updated_at: new Date().toISOString(),
      })
      .eq("family_id", family_id)
      .eq("key", "google_calendar");
    return error ? "failed" : "saved";
  });

  if (saved === "not_connected") {
    return NextResponse.json(
      { error: "Google Calendar not connected" },
      { status: 401 }
    );
  }
  if (saved === "failed") {
    return NextResponse.json(
      { error: "Failed to update settings" },
      { status: 500 }
    );
  }

  // Unticking used to stop at the setting: the calendar's row and all its
  // events stayed on every screen. Switch the unticked rows off and delete
  // their events now rather than at the next sync (lib/google-calendar-reconcile.ts).
  try {
    const reconciled = await reconcileGoogleCalendars(db, family_id, enabled_calendars);
    return NextResponse.json({ success: true, ...reconciled });
  } catch (reconcileError) {
    // Success, with a warning, not an error: the setting IS saved, and it is
    // what every sync reconciles from, so the cleanup happens at the next
    // one. A 500 here made the page revert the checkbox over a saved setting,
    // and the next toggle then sent the reverted list and silently undid it.
    console.error("Error reconciling Google calendars:", reconcileError);
    return NextResponse.json({
      success: true,
      warning: "reconcile_failed",
    });
  }
}
