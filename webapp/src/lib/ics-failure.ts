/**
 * Why testing a calendar feed failed, as a stable word the settings and
 * first-run pages show a translated sentence for. The route still sends the
 * English text as `error`, for the log; `fetchIcsCalendar` and the platform's
 * fetch only ever throw text, so this reads it.
 */
export type IcsTestFailure =
  | "bad_url"
  | "own_address"
  | "login_in_address"
  | "rate_limited"
  | "denied"
  | "not_found"
  | "http"
  | "too_large"
  | "not_calendar"
  | "unreachable"
  | "unknown";

/**
 * What `calendars.ics_last_error` holds: a failed read, or a feed that was
 * read but whose events could not all be stored, or one that was not asked. A
 * CalDAV calendar has the last two in `caldav_last_error`, beside the server's
 * own messages.
 */
export const EVENTS_NOT_SAVED = "not_saved";
/** A scheduled sync left the family's calendars out: its rules, people or sync range could not be read. */
export const FAMILY_SETTINGS_UNREADABLE = "settings_unread";
export type IcsSyncFailure = IcsTestFailure | typeof EVENTS_NOT_SAVED | typeof FAMILY_SETTINGS_UNREADABLE;

export function icsFailureReason(err: unknown): IcsTestFailure {
  const name = err instanceof Error ? err.name : "";
  const message = err instanceof Error ? err.message : String(err);
  const cause = err instanceof Error ? (err as Error & { cause?: { code?: unknown; message?: unknown } }).cause : undefined;
  const causeCode = typeof cause?.code === "string" ? cause.code : "";

  if (/must be http\(s\) or webcal|Invalid URL|Failed to parse URL/i.test(message)) return "bad_url";
  if (/Refusing to fetch/.test(`${message} ${cause?.message ?? ""}`)) return "own_address";
  if (name === "LoginInAddressError") return "login_in_address";
  const http = /HTTP (\d{3})/.exec(message);
  if (http) {
    const status = Number(http[1]);
    if (status === 401 || status === 403) return "denied";
    if (status === 404 || status === 410) return "not_found";
    return "http";
  }
  if (/too large/i.test(message)) return "too_large";
  if (/not an iCalendar document/i.test(message)) return "not_calendar";
  if (
    name === "TimeoutError" ||
    name === "AbortError" ||
    /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|UND_ERR_)/.test(causeCode) ||
    /fetch failed|timeout|aborted|ENOTFOUND|EAI_AGAIN|getaddrinfo|ECONNREFUSED|certificate/i.test(message)
  ) {
    return "unreachable";
  }
  return "unknown";
}

const KEYS: Record<IcsSyncFailure, string> = {
  bad_url: "badUrl",
  own_address: "ownAddress",
  login_in_address: "loginInAddress",
  rate_limited: "rateLimited",
  denied: "denied",
  not_found: "notFound",
  http: "http",
  too_large: "tooLarge",
  not_calendar: "notCalendar",
  unreachable: "unreachable",
  unknown: "unknown",
  not_saved: "notSaved",
  settings_unread: "settingsUnread",
};

/**
 * The key under `settings.ics.testReasons` for a failed test or sync, from
 * the `reason` the route sent or the stored `ics_last_error`. Anything it does not know, including no reason at
 * all (an older server, or the request itself failing), is "unknown".
 */
export function icsTestReasonKey(reason: unknown): string {
  return typeof reason === "string" && reason in KEYS ? KEYS[reason as IcsSyncFailure] : KEYS.unknown;
}
