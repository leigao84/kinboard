/**
 * Whether the change feed tells this page of every change right now
 * (hooks/use-realtime.ts keeps it).
 *
 * The status the screen shows is not enough: a phone that slept wakes up with
 * a stream that still calls itself open, minutes behind. The server pings
 * every 25 seconds, so a feed that was not heard from for longer than that is
 * not relied on.
 */
const HEARD_WITHIN_MS = 35_000;

let following = false;
let heardAt = 0;

/** The server has said that it hears every change, and what changed before has been asked for. An open stream alone does not say so. */
export function feedFollows(now = Date.now()): void {
  following = true;
  heardAt = now;
}

export function feedHeard(now = Date.now()): void {
  heardAt = now;
}

/** The stream closed, or the server has lost its database connection. */
export function feedLost(): void {
  following = false;
}

export function feedIsCurrent(now = Date.now()): boolean {
  return following && now - heardAt < HEARD_WITHIN_MS;
}

/**
 * The lists the feed keeps: each is read from tables whose every change
 * invalidates it, and from nothing else. A list that also depends on the
 * clock, on another service or on a table without the feed is not one.
 */
const KEPT_BY_FEED: ReadonlySet<unknown> = new Set([
  "birthdays",
  "calendars",
  "creatures",
  "events",
  "layouts",
  "media-players",
  "nav-summary",
  "notes",
  "people",
  "pocket-money-accounts",
  "point-purchases",
  "point-redemptions",
  "point-rewards",
  "schedule-changes",
  "schedules",
  "settings",
  "shopping",
  "subjects",
  "tickers",
  "todo-point-awards",
  "todos",
  "vehicles",
]);

const FRESH_MS = 60_000;
const FRESH_WITH_FEED_MS = 5 * 60_000;

/**
 * How long a query's data counts as fresh when a page opens or the window
 * gets the focus. A change marks it stale at once in any case; this is only
 * about reading again what nobody has changed. While the feed is not current,
 * everything is asked for again after a minute.
 */
export function freshFor(query: { queryKey: readonly unknown[] }): number {
  return KEPT_BY_FEED.has(query.queryKey[0]) && feedIsCurrent() ? FRESH_WITH_FEED_MS : FRESH_MS;
}
