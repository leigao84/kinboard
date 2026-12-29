import type { Calendar } from "@/types/database";

/** The parts of the stored Google status that say how its sync is doing. */
interface GoogleStatus {
  access_token?: string;
  needs_reauth?: boolean;
  failed_calendars?: unknown[];
  auto_sync?: boolean;
  auto_sync_error?: string | null;
}

type SourceRow = Pick<Calendar, "ics_url" | "ics_last_error" | "caldav_url" | "caldav_last_error">;

export interface CalendarSourceStatus {
  google: { connected: boolean; failing: boolean };
  ics: { count: number; failing: boolean };
  caldav: { count: number; failing: boolean };
  /** Any source is set up: a household on CalDAV or ICS alone is connected too. */
  connected: boolean;
  /** Any source has stopped syncing, wholly or in part. */
  failing: boolean;
}

/**
 * How the family's calendar sources are doing. The settings index, the
 * calendar settings page and the diagnostics all read it from here; each had
 * its own idea of it, so a red "Error" led to a page where all was green.
 */
export function calendarSourceStatus(
  google: GoogleStatus | null | undefined,
  calendars: readonly SourceRow[] | undefined,
): CalendarSourceStatus {
  const connected = !!google?.access_token;
  // A scheduled sync that failed as a whole names no calendar, only the error.
  // Like the Google page, that counts while the automatic sync is on.
  const failedWhole = !!google?.auto_sync && !!google.auto_sync_error;
  const googleStatus = {
    connected,
    failing: connected && (!!google?.needs_reauth || !!google?.failed_calendars?.length || failedWhole),
  };
  const icsRows = (calendars ?? []).filter((c) => !!c.ics_url);
  const caldavRows = (calendars ?? []).filter((c) => !!c.caldav_url);
  const ics = { count: icsRows.length, failing: icsRows.some((c) => !!c.ics_last_error) };
  const caldav = { count: caldavRows.length, failing: caldavRows.some((c) => !!c.caldav_last_error) };
  return {
    google: googleStatus,
    ics,
    caldav,
    connected: connected || ics.count > 0 || caldav.count > 0,
    failing: googleStatus.failing || ics.failing || caldav.failing,
  };
}
