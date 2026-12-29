import { createAdminClient } from "@/lib/db/server";
import { getMergedSetting, upsertSecrets } from "@/lib/integration-secrets";
import { resolveGoogleClient } from "@/lib/api-keys";
import { saveGoogleSyncStatus } from "@/lib/google-sync-status";
import type { PersonMappingRule } from "@/lib/calendar-person-matcher";
import type { google as GoogleApis } from "@/lib/google-apis";

export interface GoogleCalendarSettings {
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

export type GoogleClientResult =
  | { status: "ok"; oauth2Client: InstanceType<typeof GoogleApis.auth.OAuth2>; settings: GoogleCalendarSettings }
  /**
   * `needs_reauth`: Google no longer accepts the refresh token (consent
   * revoked, password changed), only connecting again helps. `failed`: the
   * token could not be refreshed this time; the next call may work.
   */
  | { status: "not_connected" | "needs_reauth" | "failed" };

// invalid_grant = dead refresh token. Distinct from a transient network blip,
// which must not ask the family to reconnect.
function isInvalidGrant(e: unknown): boolean {
  const err = e as { response?: { data?: { error?: string } }; message?: string };
  return err?.response?.data?.error === "invalid_grant" || (err?.message?.includes("invalid_grant") ?? false);
}

/**
 * A family's Google connection, its access token refreshed when it is about
 * to expire. The only place that does this: every route, both syncs, the
 * contacts sync and the Integration API go through it, so a dead connection
 * asks for a reconnect whoever notices it first.
 */
export async function getGoogleOAuth2Client(familyId: string): Promise<GoogleClientResult> {
  const settings = await getMergedSetting<GoogleCalendarSettings>(familyId, "google_calendar");
  if (!settings?.access_token) return { status: "not_connected" };

  // The family's own OAuth client from Settings, else the server's
  // (lib/api-keys.ts); none at all behaves as before, until a refresh.
  const client = await resolveGoogleClient(familyId);
  const { google } = await import("@/lib/google-apis");
  const oauth2Client = new google.auth.OAuth2(client?.clientId, client?.clientSecret);
  oauth2Client.setCredentials({
    access_token: settings.access_token,
    refresh_token: settings.refresh_token,
    expiry_date: settings.expiry_date,
  });

  if (settings.expiry_date && Date.now() >= settings.expiry_date - 60_000) {
    const db = createAdminClient();
    try {
      const { credentials: refreshed } = await oauth2Client.refreshAccessToken();
      await upsertSecrets(familyId, "google_calendar", {
        access_token: refreshed.access_token,
        ...(refreshed.refresh_token ? { refresh_token: refreshed.refresh_token } : {}),
      });
      await saveGoogleSyncStatus(db, familyId, { expiry_date: refreshed.expiry_date, needs_reauth: false });
      oauth2Client.setCredentials(refreshed);
    } catch (error) {
      console.error(`[google] Token refresh failed for family ${familyId}:`, error);
      if (!isInvalidGrant(error)) return { status: "failed" };
      await saveGoogleSyncStatus(db, familyId, { needs_reauth: true });
      return { status: "needs_reauth" };
    }
  }
  return { status: "ok", oauth2Client, settings };
}
