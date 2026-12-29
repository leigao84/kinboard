import { NextRequest, NextResponse } from "next/server";
import { resolveGoogleClient } from "@/lib/api-keys";
import { createAdminClient } from "@/lib/db/server";
import type { PersonMappingRule } from "@/lib/calendar-person-matcher";
import { getMergedSetting, upsertSecrets } from "@/lib/integration-secrets";
import { reconcileGoogleCalendars } from "@/lib/google-calendar-reconcile";
import { syncGoogleCalendarEvents } from "@/lib/google-calendar-sync";
import { googleSyncOutcome, saveGoogleSyncStatus } from "@/lib/google-sync-status";
import { requireCronAuth } from "@/lib/cron-auth";
import { recordJobRun } from "@/lib/job-runs";

interface GoogleCalendarSettings {
  access_token: string;
  refresh_token?: string;
  expiry_date?: number;
  email?: string;
  enabled_calendars?: string[];
  mapping_rules?: PersonMappingRule[];
  last_sync?: string;
  auto_sync?: boolean;
  last_auto_sync?: string;
  auto_sync_error?: string | null;
  needs_reauth?: boolean;
}

// An OAuth refresh that fails with `invalid_grant` means the refresh token is
// dead (consent revoked, password changed, token expired after long disuse).
// That's unrecoverable without the user reconnecting — distinct from a
// transient network blip, which we must NOT flag as needs-reauth.
function isInvalidGrant(e: unknown): boolean {
  const err = e as { response?: { data?: { error?: string } }; message?: string };
  return err?.response?.data?.error === "invalid_grant" || (err?.message?.includes("invalid_grant") ?? false);
}

interface SyncResult {
  familyId: string;
  success: boolean;
  synced?: number;
  created?: number;
  updated?: number;
  unchanged?: number;
  deleted?: number;
  error?: string;
}

// Sync a single family's Google Calendar
async function syncFamilyCalendar(familyId: string): Promise<SyncResult> {
  const db = createAdminClient();

  // Get settings (with real tokens merged in) for this family
  const settings = await getMergedSetting<GoogleCalendarSettings>(familyId, "google_calendar");

  if (!settings) {
    return { familyId, success: false, error: "No Google Calendar settings" };
  }

  if (!settings?.access_token) {
    return { familyId, success: false, error: "No access token" };
  }

  const enabledCalendars = settings.enabled_calendars || [];
  const mappingRules = settings.mapping_rules || [];

  // Before anything else, and before the early return below: a family that
  // unticked its last calendar is exactly the one with events to remove. This
  // is also what cleans up rows left behind before unticking did anything.
  let reconciled;
  try {
    reconciled = await reconcileGoogleCalendars(db, familyId, settings.enabled_calendars);
  } catch (reconcileError) {
    console.error(`[google-sync-cron] Error reconciling calendars for family ${familyId}:`, reconcileError);
    return { familyId, success: false, error: "Could not reconcile unticked calendars" };
  }

  if (enabledCalendars.length === 0) {
    // Nothing ticked, so nothing to report as failed (a setting from before
    // unticking cleared it, say). Written only when there is something to clear.
    if (settings.auto_sync_error) await saveGoogleSyncStatus(db, familyId, { failed_calendars: [], auto_sync_error: null });
    return { familyId, success: true, synced: 0, created: 0, updated: 0, deleted: reconciled.deletedEvents };
  }

  // Create OAuth client
  const client = await resolveGoogleClient(familyId);
  const { google } = await import("@/lib/google-apis");
  const oauth2Client = new google.auth.OAuth2(
    // The family's own OAuth client from Settings, else the server's
    // (lib/api-keys.ts); none at all behaves as before, until a refresh.
    client?.clientId,
    client?.clientSecret,
  );

  oauth2Client.setCredentials({
    access_token: settings.access_token,
    refresh_token: settings.refresh_token,
    expiry_date: settings.expiry_date,
  });

  // Token refresh if needed
  if (settings.expiry_date && Date.now() >= settings.expiry_date - 60000) {
    try {
      const { credentials: newTokens } = await oauth2Client.refreshAccessToken();

      await upsertSecrets(familyId, "google_calendar", {
        access_token: newTokens.access_token,
        ...(newTokens.refresh_token ? { refresh_token: newTokens.refresh_token } : {}),
      });

      await saveGoogleSyncStatus(db, familyId, { expiry_date: newTokens.expiry_date });

      oauth2Client.setCredentials(newTokens);
    } catch (refreshError) {
      console.error(`[google-sync-cron] Token refresh failed for family ${familyId}:`, refreshError);
      const invalidGrant = isInvalidGrant(refreshError);

      await saveGoogleSyncStatus(db, familyId, {
        last_auto_sync: new Date().toISOString(),
        auto_sync_error: "Token refresh failed",
        failed_calendars: [],
        // Only flag reconnect on a definitively-dead token, not a blip.
        ...(invalidGrant ? { needs_reauth: true } : {}),
      });
      return { familyId, success: false, error: "Token refresh failed" };
    }
  }

  try {
    const calendar = google.calendar({ version: "v3", auth: oauth2Client });

    // Shared with the "Sync now" button (lib/google-calendar-sync.ts), so the
    // two can't drift apart again.
    const result = await syncGoogleCalendarEvents({
      db,
      calendar,
      familyId,
      enabledCalendars,
      mappingRules,
      logTag: "google-sync-cron",
    });

    const now = new Date().toISOString();
    const outcome = googleSyncOutcome(result, enabledCalendars, now);
    await saveGoogleSyncStatus(db, familyId, { ...outcome, last_auto_sync: now });

    if (outcome.auto_sync_error) {
      return { familyId, success: false, error: outcome.auto_sync_error };
    }

    return {
      familyId,
      success: true,
      synced: result.synced,
      created: result.created,
      updated: result.updated,
      unchanged: result.unchanged,
      deleted: reconciled.deletedEvents + result.deleted,
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : "Unknown error";
    console.error(`[google-sync-cron] Sync error for family ${familyId}:`, err);

    // Store error in settings
    await saveGoogleSyncStatus(db, familyId, {
      last_auto_sync: new Date().toISOString(),
      auto_sync_error: errorMessage,
      failed_calendars: [],
    });

    return { familyId, success: false, error: errorMessage };
  }
}

// POST: Batch sync all families with auto_sync enabled
export async function POST(request: NextRequest) {
  // Validate cron secret
  const denied = await requireCronAuth(request);
  if (denied) return denied;
  return recordJobRun("google-sync", () => run());
}

async function run(): Promise<Response> {
  console.log("[google-sync-cron] Starting batch sync");

  const db = createAdminClient();

  // Get all families with auto_sync enabled
   
  const { data: settingsRows, error } = await db
    .from("settings")
    .select("family_id, value")
    .eq("key", "google_calendar");

  if (error) {
    console.error("[google-sync-cron] Error fetching settings:", error);
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  // Filter to only families with auto_sync enabled. Tokens now live in
  // integration_secrets, not this settings value, so the actual
  // access-token presence check happens per-family in syncFamilyCalendar
  // (via getMergedSetting) — families with no stored token still show up
  // here but fail fast there with "No access token".
  const familiesToSync = (settingsRows || []).filter((row) => {
    const settings = row.value as GoogleCalendarSettings | null;
    return settings?.auto_sync === true;
  });

  console.log(`[google-sync-cron] Found ${familiesToSync.length} families with auto_sync enabled`);

  if (familiesToSync.length === 0) {
    return NextResponse.json({
      processed: 0,
      succeeded: 0,
      failed: 0,
      message: "No families with auto_sync enabled",
      timestamp: new Date().toISOString(),
    });
  }

  // Process each family independently
  const results = await Promise.allSettled(
    familiesToSync.map((row: { family_id: string }) => syncFamilyCalendar(row.family_id))
  );

  const succeeded = results.filter(
    (r) => r.status === "fulfilled" && r.value.success
  ).length;
  const failed = results.filter(
    (r) => r.status === "rejected" || (r.status === "fulfilled" && !r.value.success)
  ).length;

  // Log individual results
  results.forEach((result, index) => {
    const familyId = familiesToSync[index].family_id;
    if (result.status === "fulfilled") {
      if (result.value.success) {
        console.log(`[google-sync-cron] Family ${familyId}: synced=${result.value.synced}, created=${result.value.created}, updated=${result.value.updated}, unchanged=${result.value.unchanged ?? 0}, deleted=${result.value.deleted}`);
      } else {
        console.error(`[google-sync-cron] Family ${familyId}: failed - ${result.value.error}`);
      }
    } else {
      console.error(`[google-sync-cron] Family ${familyId}: rejected - ${result.reason}`);
    }
  });

  console.log(`[google-sync-cron] Batch sync complete: ${succeeded} succeeded, ${failed} failed`);

  return NextResponse.json({
    processed: familiesToSync.length,
    succeeded,
    failed,
    timestamp: new Date().toISOString(),
  });
}
