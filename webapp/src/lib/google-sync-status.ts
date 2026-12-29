import { jsonObject } from "@/lib/db/json";
import type { FailedGoogleCalendar, GoogleEventsSyncResult } from "@/lib/google-calendar-sync";
import { splitSecrets } from "@/lib/integration-secrets";
import { withSettingLock } from "@/lib/setting-lock";
import type { Json } from "@/types/database";

/**
 * What a Google sync writes back to the `google_calendar` setting, for the
 * scheduled sync and "Sync now" alike.
 */

/** The parts of the setting a sync owns. Never the family's choices. */
export interface GoogleSyncStatus {
  expiry_date?: number | null;
  last_sync?: string;
  last_auto_sync?: string;
  auto_sync_error?: string | null;
  /** The calendars the last sync could not read; empty when it read them all. */
  failed_calendars?: FailedGoogleCalendar[];
  needs_reauth?: boolean;
}

const SYNC_OWNED = [
  "expiry_date", "last_sync", "last_auto_sync", "auto_sync_error", "failed_calendars", "needs_reauth",
] as const satisfies readonly (keyof GoogleSyncStatus)[];

/**
 * A setting sent by a settings page, with the sync's part as it is stored
 * now. The page sends back the whole value it read, so saving a mapping rule
 * could put an expired `expiry_date` or a cleared error back.
 */
export function withStoredSyncStatus(sent: Json, stored: unknown): Json {
  const from = jsonObject(stored as Json);
  const to = jsonObject(sent);
  if (!from || !to) return sent;
  const value: Record<string, Json | undefined> = { ...to };
  for (const key of SYNC_OWNED) {
    if (from[key] === undefined) delete value[key];
    else value[key] = from[key];
  }
  return value as Json;
}

/** No ticked calendar could be read: nothing was refreshed. */
export function everyCalendarFailed(result: Pick<GoogleEventsSyncResult, "failed">, enabledCalendars: string[]): boolean {
  return enabledCalendars.length > 0 && result.failed.filter((f) => !f.partial).length >= enabledCalendars.length;
}

/**
 * The status after a sync that ran to its end. A calendar Google would not
 * give us is named, so a wall that stops updating says which one; and
 * `last_sync` moves only when at least one calendar was really read.
 */
export function googleSyncOutcome(
  result: Pick<GoogleEventsSyncResult, "failed">,
  enabledCalendars: string[],
  now: string,
): GoogleSyncStatus {
  const nothingRead = everyCalendarFailed(result, enabledCalendars);
  return {
    ...(nothingRead ? {} : { last_sync: now, needs_reauth: false }),
    // The access token had not expired yet, but the permission behind it is gone.
    ...(nothingRead && result.failed.some((f) => f.reason.includes("invalid_grant")) ? { needs_reauth: true } : {}),
    ...failureStatus(result.failed),
  };
}

function failureStatus(failed: FailedGoogleCalendar[]) {
  return {
    failed_calendars: failed,
    auto_sync_error: failed.length > 0
      ? `Could not sync ${failed.map((f) => `"${f.name}" (${f.reason})`).join(", ")}`
      : null,
  } satisfies GoogleSyncStatus;
}

/**
 * The setting without failures of calendars that are not ticked (any more):
 * their events are gone, so there is nothing left that could be out of date.
 * With no calendar ticked, no failure is left at all.
 */
export function withoutUntickedFailures<T extends object>(setting: T): T {
  const { enabled_calendars: enabled, failed_calendars: failed, auto_sync_error: error } =
    setting as GoogleSyncStatus & { enabled_calendars?: string[] };
  if (!Array.isArray(enabled) || (!failed?.length && !error)) return setting;
  const left = (failed ?? []).filter((f) => enabled.includes(f.id));
  if (enabled.length > 0 && left.length === (failed ?? []).length) return setting;
  return { ...setting, ...failureStatus(left) };
}

/**
 * Write `status` over the setting as it is stored *now*.
 *
 * A sync takes seconds, and the family can tick a calendar or edit a mapping
 * rule while it runs — ticking one is what starts a sync. Writing back the
 * copy read at the start undid that change, and put the expired token's
 * `expiry_date` back after a refresh. A calendar unticked meanwhile is not
 * reported as failed either. Read and written in one turn with every other
 * save of this setting (lib/setting-lock.ts).
 */
export async function saveGoogleSyncStatus(dbClient: unknown, familyId: string, status: GoogleSyncStatus): Promise<void> {
  await withSettingLock(familyId, "google_calendar", async () => {
    const db = dbClient as any;
    const { data, error } = await db
      .from("settings")
      .select("value")
      .eq("family_id", familyId)
      .eq("key", "google_calendar")
      .maybeSingle();
    const stored = jsonObject(data?.value as Json);
    if (error || !stored) {
      // No row: disconnected while the sync ran, so there is no status to keep.
      if (error) console.error(`[google-sync] Could not read the settings of family ${familyId}:`, error.message);
      return;
    }
    const { publicValue } = splitSecrets("google_calendar", withoutUntickedFailures({ ...stored, ...status }));
    await db
      .from("settings")
      .update({ value: publicValue, updated_at: new Date().toISOString() })
      .eq("family_id", familyId)
      .eq("key", "google_calendar");
  });
}
